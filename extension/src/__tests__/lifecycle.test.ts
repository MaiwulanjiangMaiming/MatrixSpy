import * as cp from 'child_process';
import { EventEmitter } from 'events';
import type * as vs from 'vscode';
import { PythonBridge } from '../ipc/PythonBridge';

let mockPath = 'first';
jest.mock('child_process', () => ({ spawn: jest.fn(), execFile: jest.fn() }));
jest.mock(
    'vscode',
    () => ({
        workspace: {
            getConfiguration: () => ({
                get: (name: string, fallback: unknown) => (name === 'pythonPath' ? mockPath : fallback)
            })
        }
    }),
    { virtual: true }
);
class Child extends EventEmitter {
    stdin = Object.assign(new EventEmitter(), {
        writable: true,
        write: jest.fn(),
        end: () => this.emit('close', 0)
    });
    stdout = new EventEmitter();
    stderr = new EventEmitter();
    exitCode = null;
    kill = jest.fn();
    message(obj: object) {
        this.stdout.emit('data', Buffer.from(JSON.stringify(obj) + '\n'));
    }
    ready() {
        this.message({ action: 'ready' });
    }
    request(i = 0) {
        return JSON.parse(this.stdin.write.mock.calls[i][0]);
    }
}
const workers: Child[] = [];
const tick = () => new Promise<void>((r) => setImmediate(r));
function bridge() {
    return new PythonBridge({ extensionPath: __dirname } as vs.ExtensionContext);
}
beforeEach(() => {
    jest.clearAllMocks();
    workers.length = 0;
    mockPath = 'first';
    (cp.spawn as jest.Mock).mockImplementation(() => {
        const child = new Child();
        workers.push(child);
        return child;
    });
    (cp.execFile as unknown as jest.Mock).mockImplementation((file, args, opts, callback) => {
        callback(null, JSON.stringify({ path: file, version: '3.11.0', missing: [] }));
    });
});
test('use first complete environment and share simultaneous probes', async () => {
    const [a, b] = await Promise.all([
        PythonBridge.checkDependencies('first'),
        PythonBridge.checkDependencies('first')
    ]);
    expect(a.effectivePath).toBe('first');
    expect(b).toEqual(a);
    expect(cp.execFile).toHaveBeenCalledTimes(1);
});
test('nonzero exit without stdout never passes a dependency check', async () => {
    (cp.execFile as unknown as jest.Mock).mockImplementation((_f, _a, _o, cb) => cb(new Error('failed'), ''));
    const result = await PythonBridge.checkDependencies('broken');
    expect(result.pythonFound).toBe(false);
    expect(result.missingPackages).toContain('scipy');
});
test('all callers wait for ready and a late close cannot retire the replacement', async () => {
    const b = bridge();
    const first = Promise.all([b.parseFile(__filename), b.parseFile(__filename)]);
    await tick();
    expect(workers).toHaveLength(1);
    const child = workers[0];
    expect(child.stdin.write).not.toHaveBeenCalled();
    child.ready();
    await tick();
    for (const n of [1, 0]) {
        child.message({ success: true, _request_id: child.request(n)._request_id });
    }
    await first;
    mockPath = 'second';
    const pending = b.parseFile(__filename);
    await tick();
    expect(workers).toHaveLength(2);
    child.emit('close', 1);
    workers[1].ready();
    await tick();
    workers[1].message({ success: true, _request_id: workers[1].request()._request_id, data: { y: 2 } });
    expect((await pending).data).toEqual({ y: 2 });
    await b.dispose();
});
test('read cancellation drops the waiter, write cancellation waits for the commit result', async () => {
    const b = bridge(),
        reading = new AbortController();
    const read = b.parseFile(__filename, undefined, reading.signal);
    await tick();
    const child = workers[0];
    child.ready();
    await tick();
    reading.abort();
    await expect(read).rejects.toThrow('cancelled');
    expect(child.request(1)).toMatchObject({ action: 'cancel_request', request_id: child.request()._request_id });
    const writing = new AbortController();
    let complete = false;
    const write = b
        .saveFile(
            'file.mat',
            { fingerprint: 'v', dest_fingerprint: 'v', source_path: 'file.mat', edits: [] },
            writing.signal
        )
        .finally(() => {
            complete = true;
        });
    await tick();
    writing.abort();
    await tick();
    expect(complete).toBe(false);
    expect(child.request(3)).toMatchObject({ action: 'cancel_request', request_id: child.request(2)._request_id });
    child.message({ _request_id: child.request(2)._request_id, success: true, fingerprint: 'v2' });
    expect((await write).fingerprint).toBe('v2');
    await b.dispose();
});
