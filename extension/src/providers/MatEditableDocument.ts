import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { MatEdit, MatFileData, MatVariable, ParserResult, ViewState } from '../types';
import { fileFingerprint, validVariableName } from '../utils/fileContext';

const owns = (data: MatFileData, key: string) => Object.prototype.hasOwnProperty.call(data, key);
export const conflict = 'This MAT file changed on disk. Use Save As to keep your edits or Revert File to reload.';
export const stale = 'The document changed. Select the variable again.';

interface Snapshot {
    path: string;
    fingerprint: string;
}

async function clone(source: string, expected: string): Promise<Snapshot> {
    if (!expected || fileFingerprint(source) !== expected) {
        throw new Error(conflict);
    }
    const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'matrixspy-'));
    const target = path.join(directory, 'source.mat');
    try {
        await fs.promises.copyFile(source, target, fs.constants.COPYFILE_FICLONE | fs.constants.COPYFILE_EXCL);
        const fingerprint = fileFingerprint(target);
        if (!fingerprint || fileFingerprint(source) !== expected) {
            throw new Error(conflict);
        }
        return { path: target, fingerprint };
    } catch (e) {
        await fs.promises.rm(directory, { recursive: true, force: true });
        throw e;
    }
}

/** The preview is for display only. Every write starts at a stable original and replays the edit log. */
export class MatEditableDocument implements vscode.CustomDocument {
    readonly filePath: string;
    revision = 0;
    fingerprint = '';
    view?: ViewState;
    selection?: { name: string; info: MatVariable | null };
    data?: MatFileData;
    metadata?: Record<string, MatVariable>;
    version?: string;
    disposed = false;
    edits: MatEdit[] = [];
    private saved: MatEdit[] = this.edits;
    private recovered = false;
    private base?: ParserResult;
    private snapshot?: Snapshot;
    private names = new Map<string, string>();
    private generation = 0;
    private queue = Promise.resolve();
    private readonly changed = new vscode.EventEmitter<void>();
    readonly onDidUpdate = this.changed.event;

    constructor(
        readonly uri: vscode.Uri,
        private readonly release: (file: string) => void,
        private readonly onClose: () => void
    ) {
        this.filePath = uri.fsPath;
    }

    get dirty() {
        return this.recovered || this.edits !== this.saved;
    }
    get sourcePath() {
        return this.snapshot?.path ?? this.filePath;
    }
    get sourceFingerprint() {
        return this.snapshot?.fingerprint ?? this.fingerprint;
    }

    // Serialize refresh, snapshot creation, backups and saves. A failed task must not poison the queue.
    run<T>(action: () => Promise<T>): Promise<T> {
        const result = this.queue.then(() => {
            if (this.disposed) {
                throw new vscode.CancellationError();
            }
            return action();
        });
        this.queue = result.then(
            () => undefined,
            () => undefined
        );
        return result;
    }

    async restore(id: string) {
        const { backup, target, fingerprint, backupFingerprint } = JSON.parse(id);
        if (target !== this.filePath || typeof fingerprint !== 'string' || !path.isAbsolute(backup)) {
            throw new Error('Backup does not belong to this MAT file.');
        }
        this.snapshot = await clone(backup, backupFingerprint);
        this.fingerprint = fingerprint;
        this.recovered = true;
    }

    reset(result: ParserResult, fromDisk: boolean) {
        if (!result.success || !result.data || !result.fingerprint) {
            throw new Error(result.error || 'Incomplete MAT file response');
        }
        if (fromDisk) {
            this.releaseSnapshot();
            this.recovered = false;
        }
        if (!this.recovered) {
            this.fingerprint = result.fingerprint;
        }
        this.base = result;
        this.version = result.version;
        this.generation++;
        this.saved = [];
        this.apply(this.saved);
    }

    async prepareEdit() {
        if (!this.data) {
            throw new Error('Wait for this file to load.');
        }
        if (!this.snapshot) {
            this.snapshot = await clone(this.filePath, this.fingerprint);
        }
    }

    originalName(variable: string) {
        const key = variable.split('.')[0];
        const original = this.names.get(key);
        if (!original) {
            throw new Error('Save and refresh to read a newly added variable.');
        }
        return original + variable.slice(key.length);
    }

    edit(operation: MatEdit, label: string): vscode.CustomDocumentEditEvent<MatEditableDocument> {
        if (!this.data || !this.snapshot || this.disposed) {
            throw new Error(stale);
        }
        if (
            operation.op !== 'add' &&
            !owns(this.data, operation.op === 'rename' ? operation.oldName : operation.name)
        ) {
            throw new Error(stale);
        }
        if (operation.op !== 'delete') {
            const name = operation.op === 'rename' ? operation.newName : operation.name;
            if (!validVariableName(name) || owns(this.data, name)) {
                throw new Error('Invalid or duplicate variable name.');
            }
        }
        const before = this.edits;
        const after = [...before, operation];
        const generation = this.generation;
        const restore = (expected: MatEdit[], target: MatEdit[]) => {
            if (this.disposed || generation !== this.generation || this.edits !== expected) {
                return;
            }
            this.apply(target);
        };
        this.apply(after);
        return { document: this, label, undo: () => restore(after, before), redo: () => restore(before, after) };
    }

    private apply(edits: MatEdit[]) {
        this.edits = edits;
        const data: MatFileData = Object.assign(Object.create(null), this.base?.data);
        const metadata = Object.assign(Object.create(null), this.base?.metadata);
        this.names = new Map(Object.keys(data).map((key) => [key, key]));
        for (const op of edits) {
            if (op.op === 'add') {
                data[op.name] = op.value as MatVariable;
            } else {
                const name = op.op === 'rename' ? op.oldName : op.name;
                if (op.op === 'rename') {
                    data[op.newName] = data[name];
                    if (metadata[name]) {
                        metadata[op.newName] = metadata[name];
                    }
                    const original = this.names.get(name);
                    if (original) {
                        this.names.set(op.newName, original);
                    }
                }
                delete data[name];
                delete metadata[name];
                this.names.delete(name);
            }
        }
        this.metadata = metadata;
        this.data = data;
        this.selection = undefined;
        this.view = undefined;
        this.revision++;
        this.changed.fire();
    }

    markSaved(edits: MatEdit[], fingerprint: string) {
        this.saved = edits;
        this.fingerprint = fingerprint;
        this.recovered = false;
    }

    private releaseSnapshot() {
        if (!this.snapshot) {
            return;
        }
        this.release(this.snapshot.path);
        const directory = path.dirname(this.snapshot.path);
        this.snapshot = undefined;
        void fs.promises
            .rm(directory, { recursive: true, force: true })
            .catch(() => console.warn('MatrixSpy could not remove a temporary snapshot.'));
    }

    dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.changed.dispose();
        this.onClose();
        void this.queue.then(() => {
            this.releaseSnapshot();
            this.release(this.filePath);
        });
    }
}
