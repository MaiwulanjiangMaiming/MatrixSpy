jest.mock(
    'vscode',
    () => ({
        EventEmitter: class {
            callbacks = new Set<(arg: unknown) => void>();
            event = (callback: (arg: unknown) => void) => {
                this.callbacks.add(callback);
                return { dispose: () => this.callbacks.delete(callback) };
            };
            fire = (arg: unknown) => this.callbacks.forEach((f) => f(arg));
            dispose = () => this.callbacks.clear();
        },
        CancellationError: class extends Error {},
        TabInputCustom: class {
            viewType = 'matrixspy.matFile';
            constructor(public uri: unknown) {}
        },
        TreeItem: class {},
        ThemeIcon: class {},
        TreeItemCollapsibleState: { Collapsed: 1, None: 0 },
        Uri: { file: (fsPath: string) => ({ scheme: 'file', fsPath }) },
        window: { tabGroups: { activeTabGroup: {} }, showWarningMessage: jest.fn() },
        workspace: { getConfiguration: () => ({ get: () => ({}) }) },
        commands: { executeCommand: jest.fn() }
    }),
    { virtual: true }
);

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as vs from 'vscode';
import type { PythonBridge } from '../ipc/PythonBridge';
import { MatFileEditorProvider } from '../providers/CustomEditorProvider';
import type { MatEditableDocument } from '../providers/MatEditableDocument';
import { MatVariableTreeDataProvider } from '../providers/MatVariableTreeDataProvider';
import { fileFingerprint, validVariableName } from '../utils/fileContext';
import type { SaveRequest } from '../types';
import type { WebviewToExtension, ExtensionToWebview } from '../types/messages';

const token = {
    isCancellationRequested: false,
    onCancellationRequested: () => ({ dispose() {} })
} as vs.CancellationToken;
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
function activate(file: string) {
    const input = new vs.TabInputCustom(vs.Uri.file(file), 'matrixspy.matFile');
    Object.assign(vs.window.tabGroups.activeTabGroup, { activeTab: { input } });
}
function panel() {
    const receive = new vs.EventEmitter<WebviewToExtension>();
    const dispose = new vs.EventEmitter<void>();
    const posts: ExtensionToWebview[] = [];
    const panel = {
        webview: { onDidReceiveMessage: receive.event, postMessage: (m: ExtensionToWebview) => posts.push(m) },
        onDidDispose: dispose.event,
        onDidChangeViewState: token.onCancellationRequested
    } as unknown as vs.WebviewPanel;
    return { panel, receive, dispose, posts };
}
const read = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8'));
const parse = async (p: string) => ({ success: true, data: read(p), fingerprint: fileFingerprint(p) });
const save = async (p: string, req: SaveRequest) => {
    expect(fileFingerprint(p)).toBe(req.dest_fingerprint);
    expect(fileFingerprint(req.source_path)).toBe(req.fingerprint);
    const data = read(req.source_path);
    for (const e of req.edits) {
        if (e.op === 'rename') {
            data[e.newName] = data[e.oldName];
            delete data[e.oldName];
        } else if (e.op === 'delete') {
            delete data[e.name];
        } else {
            data[e.name] = e.value;
        }
    }
    fs.writeFileSync(p, JSON.stringify(data));
    return { success: true, fingerprint: fileFingerprint(p) };
};
const bridge = {
    closeFile: jest.fn(),
    parseFile: jest.fn(parse),
    saveFile: jest.fn(save),
    loadSlice: jest.fn().mockResolvedValue({ success: true, data: {} }),
    loadStats: jest.fn()
};
const sync = jest.fn();
let root: string, a: string, b: string, editor: MatFileEditorProvider;
const events: vs.CustomDocumentEditEvent<MatEditableDocument>[] = [];
async function open(file: string, backupId?: string) {
    activate(file);
    const doc = await editor.openCustomDocument(
        vs.Uri.file(file),
        { backupId, untitledDocumentData: undefined },
        token
    );
    const page = panel();
    const loaded = editor.resolveCustomEditor(doc, page.panel, token);
    page.receive.fire({ command: 'ready' });
    await loaded;
    return { doc, ...page };
}
beforeEach(() => {
    jest.clearAllMocks();
    events.length = 0;
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'matrixspy-test-'));
    a = path.join(root, 'A.mat');
    b = path.join(root, 'B.mat');
    fs.writeFileSync(
        a,
        JSON.stringify({ x: 1, Deep: { sub: { leaf: 42 } }, cells: { _type: 'cell', data: [{ n: null }] } })
    );
    fs.writeFileSync(b, JSON.stringify({ x: 2 }));
    editor = new MatFileEditorProvider(
        { extension: { packageJSON: { version: '2' } } } as vs.ExtensionContext,
        bridge as unknown as PythonBridge,
        { sync, recent: jest.fn() }
    );
    editor.onDidChangeCustomDocument((event) => events.push(event));
});
afterEach(async () => {
    editor.dispose();
    await settle();
    fs.rmSync(root, { force: true, recursive: true });
});

test('slow A, foreground B and stale tree actions stay isolated', async () => {
    let resume!: () => void;
    bridge.parseFile.mockImplementationOnce(async (file) => {
        await new Promise<void>((r) => {
            resume = r;
        });
        return parse(file);
    });
    const first = open(a);
    await settle();
    const second = await open(b);
    resume();
    const old = await first;
    expect(sync).toHaveBeenLastCalledWith(second.doc);
    expect(second.posts).toHaveLength(1);
    expect(old.posts[0]).toMatchObject({ data: { file_path: a } });
    await expect(editor.edit(old.doc, 1, { op: 'delete', name: 'x' }, 'delete')).rejects.toThrow('changed');
    editor.showVariable(a, 1, 'x');
    expect(second.posts).toHaveLength(1);
    expect(second.doc.data?.x).toBe(2);
    old.doc.dispose();
    expect(editor.cache.has(a)).toBe(false);
    expect(editor.cache.has(b)).toBe(true);
});
test('refresh targets only its initiating panel and reused panels replay the latest data', async () => {
    const first = await open(a);
    const second = await open(b);
    activate(a);
    fs.writeFileSync(a, '{"y":20}');
    const loading = editor.refresh(first.doc);
    activate(b);
    await loading;
    first.receive.fire({ command: 'ready' });
    expect(first.posts.slice(-2)).toEqual([
        expect.objectContaining({ revision: 2 }),
        expect.objectContaining({ revision: 2 })
    ]);
    expect(first.doc.data).toEqual({ y: 20 });
    expect(second.posts).toHaveLength(1);
});
test('tree resolves nested cells and struct leaves without dropping ancestors', async () => {
    const { doc } = await open(a);
    const tree = new MatVariableTreeDataProvider();
    tree.setDocument(doc);
    const [deep, cells] = tree.getChildren();
    expect(tree.getChildren(tree.getChildren(deep)[0])[0].metadata.path).toBe('Deep.sub.leaf');
    expect(tree.getChildren(tree.getChildren(cells)[0])[0].metadata.path).toBe('cells.{1}.n');
    tree.setDocument(undefined);
    expect(tree.getChildren()).toEqual([]);
});
test('rename uses original path for lazy planes, save then undo/redo updates every view', async () => {
    const page = await open(a);
    const doc = page.doc;
    await editor.edit(doc, 1, { op: 'rename', oldName: 'Deep', newName: 'd' }, 'rename');
    expect(doc.dirty).toBe(true);
    const slice = {
        command: 'loadSlice',
        variableName: 'd.sub.leaf',
        revision: 2,
        axis: 0,
        index: 1,
        requestId: 17
    } as const;
    page.receive.fire(slice);
    await settle();
    expect(bridge.loadSlice).toHaveBeenCalledWith(
        doc.sourcePath,
        'Deep.sub.leaf',
        0,
        1,
        expect.anything(),
        expect.anything()
    );
    expect(page.posts.at(-1)).toMatchObject({
        command: 'sliceLoaded',
        variableName: slice.variableName,
        requestId: 17
    });
    await editor.saveCustomDocument(doc, token);
    expect(doc.dirty).toBe(false);
    expect(read(a).d).toBeDefined();
    await events[0].undo();
    expect(doc.dirty).toBe(true);
    expect(page.posts.at(-1)).toMatchObject({ revision: 3, data: { data: { Deep: { sub: { leaf: 42 } } } } });
    await editor.saveCustomDocument(doc, token);
    expect(read(a).Deep).toBeDefined();
    await events[0].redo();
    expect(editor.cache.get(a)).toEqual(doc.data);
    expect(doc.dirty).toBe(true);
    await editor.revertCustomDocument(doc, token);
    await events[0].redo();
    expect(doc.dirty).toBe(false);
    expect(doc.data?.Deep).toBeDefined();
    expect(page.posts.at(-1)).toMatchObject({ revision: 5 });
});
test('external rewrite blocks save but preserves an independent Save As source', async () => {
    const { doc } = await open(a);
    await editor.edit(doc, 1, { op: 'delete', name: 'x' }, 'delete');
    fs.writeFileSync(a, '{"changed":5}');
    await expect(editor.saveCustomDocument(doc, token)).rejects.toThrow('changed');
    expect(read(a)).toEqual({ changed: 5 });
    const other = path.join(root, 'copy.mat');
    await editor.saveCustomDocumentAs(doc, vs.Uri.file(other), token);
    expect(read(other).Deep.sub.leaf).toBe(42);
    expect(read(other).x).toBeUndefined();
    await open(b);
    await expect(editor.saveCustomDocumentAs(doc, vs.Uri.file(b), token)).rejects.toThrow('already open');
});
test('failed backup does not report success, restored backup survives deletion and checks disk', async () => {
    const { doc } = await open(a);
    const backup = { destination: vs.Uri.file(path.join(root, 'backups', 'file')) };
    await editor.edit(doc, 1, { op: 'add', name: 'zero', value: 0 }, 'add');
    bridge.saveFile.mockResolvedValueOnce({ success: false, fingerprint: null });
    await expect(editor.backupCustomDocument(doc, backup, token)).rejects.toThrow('failed');
    const saved = await editor.backupCustomDocument(doc, backup, token);
    doc.dispose();
    const restored = await open(a, saved.id);
    await saved.delete();
    expect(restored.doc.dirty).toBe(true);
    expect(restored.doc.data?.zero).toBe(0);
    expect(read(a).zero).toBeUndefined();
    await editor.saveCustomDocument(restored.doc, token);
    expect(read(a).zero).toBe(0);
    expect(restored.doc.dirty).toBe(false);
});
test('refresh of dirty data allows cancellation, and a queued stale save never writes', async () => {
    const { doc } = await open(a);
    const edit = editor.edit(doc, 1, { op: 'delete', name: 'x' }, 'delete');
    const staleSave = editor.saveCustomDocument(doc, token);
    await Promise.all([edit, expect(staleSave).rejects.toBeInstanceOf(vs.CancellationError)]);
    await editor.refresh(doc);
    expect(doc.dirty).toBe(true);
    expect(bridge.saveFile).not.toHaveBeenCalled();
    expect(vs.commands.executeCommand).not.toHaveBeenCalled();
});
test.each(['_hidden', 'while', 'a'.repeat(64), '3d', 'a.x', ''])('reject invalid MATLAB name %s', (name) => {
    expect(validVariableName(name)).toBe(false);
});
