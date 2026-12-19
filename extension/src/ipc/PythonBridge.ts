import * as vscode from 'vscode';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { spawn, execFile, ChildProcess } from 'child_process';
import { StringDecoder } from 'string_decoder';
import { MatStatistics, ParserResult, PlaneOptions, SliceResult, SaveRequest, WriteResult } from '../types';
import { createError, ERROR_CODES, getUserMessage } from '../utils/errorHandler';

export interface DependencyCheckResult {
    pythonFound: boolean;
    pythonVersion: string | null;
    effectivePath: string | null;
    missingPackages: string[];
    allDependenciesMet: boolean;
    excel?: boolean;
}
interface PendingRequest {
    resolve: (value: unknown) => void;
    reject: (reason: unknown) => void;
    timer?: ReturnType<typeof setTimeout>;
    cleanup?: () => void;
    write: boolean;
}
interface RequestOptions {
    timeoutMs?: number;
    progressCallback?: (progress: number, stage: string) => void;
    signal?: AbortSignal;
}
export interface CompareOptions {
    rtol?: number;
    atol?: number;
    equal_nan?: boolean;
}
export interface Difference {
    shape?: number[];
    dtype1?: string;
    dtype2?: string;
    note?: string;
    diff_abs_max?: number | null;
    diff_abs_mean?: number | null;
    mismatch_count?: number;
    max_index?: number[];
    relative_max?: number | null;
    first_nonfinite_index?: number[];
    nonfinite_mismatch_count?: number;
    shape1?: number[];
    shape2?: number[];
}
export interface CompareResult {
    success: boolean;
    added: string[];
    deleted: string[];
    modified: string[];
    unchanged: string[];
    uncomparable: string[];
    failed: string[];
    fingerprints: string[];
    diff_details: Record<string, Difference>;
}
const packages = ['numpy', 'scipy', 'h5py'];
const check = `import sys,json,importlib
missing=[]
for name in ${JSON.stringify([...packages, 'openpyxl'])}:
    try: importlib.import_module(name)
    except Exception: missing.append(name)
print(json.dumps(dict(version=sys.version.split()[0],path=sys.executable,missing=missing)))`;

export class PythonBridge {
    private static readonly MAX_STDOUT_BUFFER = 64 * 1024 * 1024;
    private static readonly checking = new Map<string, Promise<DependencyCheckResult>>();
    private readonly scriptPath: string;
    private daemonProcess: ChildProcess | null = null;
    private lastPythonPath: string | null = null;
    private resolvedInterpreter: { configuredPath: string; effectivePath: string } | null = null;
    private startPromise: Promise<void> | null = null;
    private disposed = false;
    private nextRequestId = 1;
    private pendingRequests = new Map<number, PendingRequest>();
    private progressCallbacks = new Map<number, NonNullable<RequestOptions['progressCallback']>>();
    private decoder = new StringDecoder('utf8');
    private stdoutBuffer = '';
    private discarding = false;
    private daemonReadyReceived = false;
    private heartbeatInterval?: ReturnType<typeof setInterval>;

    constructor(context: vscode.ExtensionContext) {
        this.scriptPath = path.join(context.extensionPath, 'python', 'high_perf_parser.py');
    }

    private get pythonPath(): string {
        return vscode.workspace.getConfiguration('matrixspy').get<string>('pythonPath', 'python3');
    }

    private static pythonCandidates(configured: string): string[] {
        const home = os.homedir();
        const win = process.platform === 'win32';
        const local = path.join(home, '.matrixspy-venv', win ? 'Scripts/python.exe' : 'bin/python');
        const candidates = win
            ? [local, 'python', 'py', 'python3']
            : [
                  local,
                  'python3',
                  'python',
                  '/opt/homebrew/bin/python3',
                  '/usr/local/bin/python3',
                  '/opt/anaconda3/bin/python',
                  '/opt/miniconda3/bin/python',
                  path.join(home, 'anaconda3/bin/python'),
                  path.join(home, 'miniconda3/bin/python')
              ];
        return [...new Set([configured, ...candidates])].filter(
            (p) => p && (!path.isAbsolute(p) || fs.existsSync(p))
        );
    }

    static probe(candidate: string): Promise<DependencyCheckResult | undefined> {
        return new Promise((resolve) => {
            execFile(
                candidate,
                ['-B', '-c', check],
                {
                    timeout: 15000,
                    windowsHide: true,
                    encoding: 'utf8',
                    cwd: os.homedir()
                },
                (error, output) => {
                    if (error || !output.trim()) {
                        resolve(undefined);
                        return;
                    }
                    try {
                        const info = JSON.parse(output.trim().split('\n').pop()!);
                        if (
                            !Array.isArray(info.missing) ||
                            !info.path ||
                            !/^3\.\d+\./.test(info.version) ||
                            Number(info.version.split('.')[1]) < 10
                        ) {
                            resolve(undefined);
                            return;
                        }
                        const missing = packages.filter((k) => info.missing.includes(k));
                        resolve({
                            pythonFound: true,
                            pythonVersion: 'Python ' + info.version,
                            effectivePath: info.path,
                            missingPackages: missing,
                            allDependenciesMet: !missing.length,
                            excel: !info.missing.includes('openpyxl')
                        });
                    } catch {
                        resolve(undefined);
                    }
                }
            );
        });
    }

    static checkDependencies(configured: string): Promise<DependencyCheckResult> {
        const ongoing = this.checking.get(configured);
        if (ongoing) {
            return ongoing;
        }
        const work = this.discover(configured).finally(() => this.checking.delete(configured));
        this.checking.set(configured, work);
        return work;
    }

    private static async discover(configured: string): Promise<DependencyCheckResult> {
        let best: DependencyCheckResult = {
            pythonFound: false,
            pythonVersion: null,
            effectivePath: null,
            missingPackages: [...packages],
            allDependenciesMet: false
        };
        const candidates = this.pythonCandidates(configured);
        // An explicitly chosen, complete environment always wins. Probe fallbacks in small batches.
        for (let i = 0; i < candidates.length; i += i ? 2 : 1) {
            const batch = candidates.slice(i, i + (i ? 2 : 1));
            const results = await Promise.all(batch.map((c) => this.probe(c)));
            for (const result of results) {
                if (!result) {
                    continue;
                }
                if (result.allDependenciesMet) {
                    return result;
                }
                if (!best.pythonFound || result.missingPackages.length < best.missingPackages.length) {
                    best = result;
                }
            }
        }
        return best;
    }

    invalidateEnvironment(): void {
        this.resolvedInterpreter = null;
    }

    private async resolveInterpreter(): Promise<string> {
        const configuredPath = this.pythonPath;
        if (this.resolvedInterpreter?.configuredPath === configuredPath) {
            return this.resolvedInterpreter.effectivePath;
        }
        const result = await PythonBridge.checkDependencies(configuredPath);
        if (!result.effectivePath) {
            throw new Error('Python 3 not found. Open MatrixSpy: Show Setup Wizard.');
        }
        if (!result.allDependenciesMet) {
            throw new Error(
                `${result.effectivePath} is missing ${result.missingPackages.join(', ')}. Run MatrixSpy: Install Python Dependencies.`
            );
        }
        this.resolvedInterpreter = { configuredPath, effectivePath: result.effectivePath };
        return result.effectivePath;
    }

    private async ensureDaemon(): Promise<void> {
        if (this.disposed) {
            throw new Error('PythonBridge disposed');
        }
        const interpreter = await this.resolveInterpreter();
        if (this.disposed) {
            throw new Error('PythonBridge disposed');
        }
        if (this.startPromise) {
            await this.startPromise;
            if (this.lastPythonPath !== interpreter) {
                return this.ensureDaemon();
            }
            return;
        }
        if (
            this.daemonProcess &&
            this.daemonProcess.exitCode === null &&
            this.lastPythonPath === interpreter &&
            this.daemonReadyReceived
        ) {
            return;
        }
        if (this.daemonProcess) {
            if ([...this.pendingRequests.values()].some((p) => p.write)) {
                throw new Error('A write is in progress. Retry after it completes.');
            }
            this.retire(this.daemonProcess, 'Python interpreter changed');
        }
        this.startPromise = this.startDaemon(interpreter).finally(() => {
            this.startPromise = null;
        });
        return this.startPromise;
    }

    private retire(child: ChildProcess, reason: string): void {
        if (this.daemonProcess !== child) {
            return;
        }
        this.daemonProcess = null;
        this.lastPythonPath = null;
        this.daemonReadyReceived = false;
        this.stdoutBuffer = '';
        this.decoder = new StringDecoder('utf8');
        this.discarding = false;
        this.stopHeartbeat();
        this.rejectAllPending(reason);
        if (child.exitCode === null && !child.killed) {
            child.kill();
        }
    }

    private startDaemon(interpreter: string): Promise<void> {
        return new Promise((resolve, reject) => {
            const child = spawn(interpreter, ['-B', '-u', this.scriptPath, '--daemon'], {
                stdio: ['pipe', 'pipe', 'pipe'],
                windowsHide: true,
                env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
            });
            this.daemonProcess = child;
            this.lastPythonPath = interpreter;
            let stderr = '';
            let started = false;
            const fail = (reason: string) => {
                clearTimeout(timeout);
                if (!started) {
                    reject(new Error(reason));
                }
                this.retire(child, reason);
            };
            const timeout = setTimeout(() => fail('Python startup timed out: ' + stderr), 30000);
            child.on('error', (e) => fail(e.message));
            child.stdin?.on('error', (e) => fail(e.message));
            child.once('close', (code) => fail(`Python exited (${code}). ${stderr}`));
            child.stderr?.on('data', (chunk) => {
                stderr = (stderr + chunk.toString()).slice(-1000);
            });
            child.stdout?.on('data', (data: Buffer) => {
                if (this.daemonProcess !== child) {
                    return;
                }
                this.handleStdoutData(data);
                if (!started && this.daemonReadyReceived) {
                    started = true;
                    clearTimeout(timeout);
                    this.startHeartbeat(child);
                    resolve();
                }
            });
        });
    }

    private stopHeartbeat(): void {
        clearInterval(this.heartbeatInterval);
        this.heartbeatInterval = undefined;
    }

    private startHeartbeat(child: ChildProcess): void {
        this.stopHeartbeat();
        this.heartbeatInterval = setInterval(async () => {
            if (this.disposed || this.daemonProcess !== child || this.pendingRequests.size) {
                return;
            }
            try {
                const res = await this.sendRequest<{ action: string }>({ action: 'ping' }, { timeoutMs: 10000 });
                if (res.action !== 'pong') {
                    throw new Error('Missing heartbeat');
                }
            } catch {
                if (!this.pendingRequests.size) {
                    this.retire(child, 'Python stopped responding');
                }
            }
        }, 30000);
        this.heartbeatInterval.unref?.();
    }

    private handleStdoutData(data: Buffer): void {
        const chunk = this.decoder.write(data);
        // Scan each incoming chunk once. Re-splitting the entire accumulated line is quadratic.
        let start = 0;
        while (start < chunk.length) {
            const end = chunk.indexOf('\n', start);
            const part = chunk.slice(start, end < 0 ? undefined : end);
            if (!this.discarding && this.stdoutBuffer.length + part.length > PythonBridge.MAX_STDOUT_BUFFER) {
                this.stdoutBuffer = '';
                this.discarding = true;
                this.rejectAllPending('Response exceeds 64 MiB. Request a smaller plane or region.', false);
            }
            if (!this.discarding) {
                this.stdoutBuffer += part;
            }
            if (end < 0) {
                return;
            }
            const line = this.stdoutBuffer;
            this.stdoutBuffer = '';
            this.discarding = false;
            start = end + 1;
            if (!line.trim()) {
                continue;
            }
            let message;
            try {
                message = JSON.parse(line);
            } catch {
                continue;
            }
            if (!message || typeof message !== 'object') {
                continue;
            }
            const id = message._request_id;
            if (message.action === 'ready' && id === undefined) {
                this.daemonReadyReceived = true;
            } else if ('progress' in message && !('success' in message)) {
                this.progressCallbacks.get(id)?.(message.progress, message.stage || '');
            } else if (id !== undefined) {
                this.take(id)?.resolve(message);
            } else if (message.code === 'REQUEST_TOO_LARGE') {
                this.rejectAllPending('Request exceeds the daemon limit', false);
            }
        }
    }

    private take(id: number) {
        const pending = this.pendingRequests.get(id);
        if (!pending) {
            return;
        }
        clearTimeout(pending.timer);
        pending.cleanup?.();
        this.progressCallbacks.delete(id);
        this.pendingRequests.delete(id);
        return pending;
    }

    private rejectAllPending(message: string, includeWrites = true) {
        for (const [id, p] of this.pendingRequests) {
            if (includeWrites || !p.write) {
                this.take(id)?.reject(new Error(message));
            }
        }
    }

    private notify(request: object) {
        if (!this.daemonReadyReceived || !this.daemonProcess?.stdin?.writable) {
            return;
        }
        this.daemonProcess.stdin.write(JSON.stringify({ ...request, _request_id: this.nextRequestId++ }) + '\n');
    }

    closeFile(filePath: string) {
        this.notify({ action: 'close_file', path: filePath });
    }

    private async sendRequest<T>(request: Record<string, unknown>, options: RequestOptions = {}): Promise<T> {
        const { signal, progressCallback } = options;
        signal?.throwIfAborted();
        await this.ensureDaemon();
        signal?.throwIfAborted();
        const child = this.daemonProcess;
        if (this.disposed || !child?.stdin?.writable) {
            throw new Error('Python process unavailable. Retry.');
        }
        const id = this.nextRequestId++;
        const write = ['save_file', 'export_data', 'export_hdf5', 'export_xlsx'].includes(String(request.action));
        const line = JSON.stringify({ ...request, _request_id: id }) + '\n';
        if (Buffer.byteLength(line) > PythonBridge.MAX_STDOUT_BUFFER) {
            throw new Error('Request exceeds 64 MiB. Reduce the selection.');
        }
        return new Promise<T>((resolve, reject) => {
            const cancel = (reason: Error) => {
                const p = this.take(id);
                if (p) {
                    if (child === this.daemonProcess) {
                        this.notify({ action: 'cancel_request', request_id: id });
                    }
                    p.reject(reason);
                }
            };
            const onAbort = () => {
                if (!write) {
                    cancel(new Error('Request cancelled'));
                } else if (child === this.daemonProcess) {
                    this.notify({ action: 'cancel_request', request_id: id });
                }
            };
            const pending: PendingRequest = { write, reject, resolve: (value) => resolve(value as T) };
            // Never report a write as timed out while the daemon may still atomically commit it.
            if (!write) {
                pending.timer = setTimeout(
                    () => cancel(new Error('Python request timed out')),
                    options.timeoutMs ?? 60000
                );
            }
            if (signal) {
                signal.addEventListener('abort', onAbort, { once: true });
                pending.cleanup = () => signal.removeEventListener('abort', onAbort);
            }
            this.pendingRequests.set(id, pending);
            if (progressCallback) {
                this.progressCallbacks.set(id, progressCallback);
            }
            try {
                child.stdin!.write(line, (err) => {
                    if (err) {
                        this.take(id)?.reject(err);
                    }
                });
            } catch (error) {
                this.take(id)?.reject(error);
            }
        });
    }

    private getMaxFileSizeMB() {
        const config = vscode.workspace.getConfiguration('matrixspy');
        const customized = (name: string) => {
            const values = config.inspect?.<number>(name);
            return values?.workspaceFolderValue ?? values?.workspaceValue ?? values?.globalValue;
        };
        const value =
            customized('maxFileSizeMB') ??
            customized('maxDataSize') ??
            config.get<number>('maxFileSizeMB') ??
            config.get<number>('maxDataSize') ??
            100;
        return Number.isFinite(value) ? Math.max(1, Math.min(value, 4096)) : 100;
    }

    private checkFile(filePath: string) {
        const size = fs.statSync(filePath).size / 1048576;
        const limit = this.getMaxFileSizeMB();
        if (size > limit) {
            throw createError(
                `File too large (${size.toFixed(1)} MiB). Increase matrixspy.maxFileSizeMB (${limit} MiB).`,
                ERROR_CODES.FILE_TOO_LARGE
            );
        }
        return size;
    }

    private async read<T extends { success: boolean; error?: string }>(
        payload: Record<string, unknown>,
        options: RequestOptions
    ): Promise<T> {
        const result = await this.sendRequest<T>(payload, options);
        if (!result.success) {
            throw new Error(result.error || 'Unable to read MAT data');
        }
        return result;
    }

    async parseFile(
        filePath: string,
        progressCallback?: RequestOptions['progressCallback'],
        signal?: AbortSignal
    ): Promise<ParserResult> {
        const size = this.checkFile(filePath);
        return this.read(
            { action: 'load_file', path: filePath },
            { progressCallback, signal, timeoutMs: Math.min(60000 + size * 2000, 300000) }
        );
    }

    async loadStats(file: string, variable: string, fingerprint: string, signal: AbortSignal) {
        this.checkFile(file);
        return this.read<{ success: boolean; statistics: MatStatistics }>(
            { action: 'load_stats', path: file, variable, fingerprint },
            { timeoutMs: 300000, signal }
        );
    }

    async loadSlice(
        filePath: string,
        variable: string,
        axis: number,
        index: number,
        options: PlaneOptions & { fingerprint?: string } = {},
        signal?: AbortSignal
    ): Promise<SliceResult> {
        this.checkFile(filePath);
        return this.read(
            {
                action: 'load_slice',
                path: filePath,
                variable,
                axis,
                index,
                axes: options.axes,
                indices: options.indices,
                region: options.region,
                stride: options.stride,
                transform: options.transform,
                precision: options.precision,
                fingerprint: options.fingerprint
            },
            { timeoutMs: 60000, signal }
        );
    }

    async compareFiles(
        path1: string,
        path2: string,
        options: CompareOptions = {},
        signal?: AbortSignal
    ): Promise<CompareResult> {
        this.checkFile(path1);
        this.checkFile(path2);
        return this.read({ action: 'compare_files', path1, path2, ...options }, { timeoutMs: 300000, signal });
    }

    async saveFile(filePath: string, request: SaveRequest, signal?: AbortSignal): Promise<WriteResult> {
        return this.sendRequest({ ...request, path: filePath, action: 'save_file' }, { signal });
    }

    async exportData(request: Record<string, unknown>): Promise<WriteResult> {
        return this.sendRequest({ ...request, action: 'export_data' });
    }

    async dispose(): Promise<void> {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.stopHeartbeat();
        const child = this.daemonProcess;
        if (!child) {
            return;
        }
        this.rejectAllPending('MatrixSpy closed', false);
        try {
            const closed = new Promise<void>((resolve) => {
                const timeout = setTimeout(resolve, 5000);
                child.once('close', () => {
                    clearTimeout(timeout);
                    resolve();
                });
            });
            this.notify({ action: 'shutdown' });
            child.stdin?.end();
            await closed;
        } catch (error) {
            console.warn(getUserMessage(error));
        }
        this.retire(child, 'MatrixSpy closed');
    }
}
