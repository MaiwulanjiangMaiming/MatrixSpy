// Run inside an isolated VS Code extension host. Never load the repository's node_modules.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const vscode = require('vscode');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check, message) {
    for (let i = 0; i < 300; i++) {
        if (check()) return;
        await pause(100);
    }
    throw new Error(message);
}

exports.run = async function run() {
    const ext = vscode.extensions.getExtension('maiwulanjiangmaiming.matrixspy');
    const output = { vscode: vscode.version, version: ext?.packageJSON.version };
    try {
        assert(ext, 'MatrixSpy package is missing');
        // Capture the real provider object in the test host, without adding a
        // test-only command to the shipped extension or automating modal prompts.
        const provider = require(
            path.join(ext.extensionPath, 'out/providers/CustomEditorProvider.js')
        ).MatFileEditorProvider;
        const original = provider.prototype.resolveCustomEditor;
        let editor;
        provider.prototype.resolveCustomEditor = function (...args) {
            editor = this;
            return original.apply(this, args);
        };
        const api = await ext.activate();
        assert(ext.isActive);
        const sample = vscode.Uri.file(path.join(__dirname, 'smoke.mat'));
        const data = await api.parseMatFile(sample);
        output.parsed = data.demo?.shape;
        assert.deepEqual(output.parsed, [2, 3, 4]);
        const host = require(path.join(ext.extensionPath, 'out/extension.js'));
        const commands = await vscode.commands.getCommands(true);
        for (const { command } of ext.packageJSON.contributes.commands)
            assert(commands.includes(command), command);
        output.commands = ext.packageJSON.contributes.commands.length;
        await api.openMatFile(sample);
        const tab = () => vscode.window.tabGroups.activeTabGroup.activeTab;
        await waitFor(
            () => tab()?.input?.viewType === 'matrixspy.matFile' && host.getDocumentContext(sample.fsPath),
            'Viewer failed to open'
        );
        output.openTab = tab().input.viewType;
        // The classic welcome screen waits for an explicit selection from either tree.
        await waitFor(() => editor.editors.get(editor.getDocument(sample.fsPath))?.ready, 'Webview not ready');
        await vscode.commands.executeCommand('matrixspy.showVariable', 'demo', sample.fsPath,
            host.getDocumentContext(sample.fsPath).revision);
        await waitFor(
            () => host.getDocumentContext(sample.fsPath)?.view?.variableName === 'demo',
            'Webview not ready'
        );
        output.view = host.getDocumentContext(sample.fsPath).view;
        const doc = editor.getDocument(sample.fsPath);
        await editor.edit(doc, doc.revision, { op: 'rename', oldName: 'demo', newName: 'renamed' }, 'Rename');
        await waitFor(() => tab().isDirty && doc.view?.variableName === 'renamed', 'Rename did not appear');
        await vscode.commands.executeCommand('workbench.action.files.save');
        await waitFor(() => !tab().isDirty && !doc.dirty, 'Save did not finish');
        assert.deepEqual((await api.parseMatFile(sample)).renamed.shape, [2, 3, 4]);
        await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
        await vscode.commands.executeCommand('undo');
        await waitFor(() => doc.view?.variableName === 'demo' && doc.dirty, 'Undo did not reach the viewer');
        await vscode.commands.executeCommand('redo');
        await waitFor(() => doc.view?.variableName === 'renamed' && !doc.dirty, 'Redo did not reach the viewer');
        await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
        await vscode.commands.executeCommand('undo');
        await waitFor(() => doc.dirty && doc.view?.variableName === 'demo', 'Second undo did not apply');
        await vscode.commands.executeCommand('workbench.action.files.save');
        await waitFor(() => !doc.dirty && !tab().isDirty, 'Save after undo failed');
        assert.deepEqual((await api.parseMatFile(sample)).demo.shape, [2, 3, 4]);
        output.editRoundTrip = true;
        const first = host.getDocumentContext(sample.fsPath);
        assert(!first.dirty);
        await vscode.commands.executeCommand('matrixspy.refreshVariables');
        await waitFor(() => host.getDocumentContext(sample.fsPath)?.revision > first.revision, 'Refresh failed');
        const other = vscode.Uri.file(path.join(__dirname, 'other.mat'));
        await vscode.commands.executeCommand('vscode.openWith', other, 'matrixspy.matFile', { preview: false });
        await waitFor(() => host.getFileDataCache().has(other.fsPath), 'Second document failed');
        assert.equal(host.getFileDataCache().get(other.fsPath).x, 42);
        assert.equal(tab().input.uri.fsPath, other.fsPath);
        await vscode.commands.executeCommand('workbench.action.previousEditor');
        await waitFor(() => tab()?.input?.uri?.fsPath === sample.fsPath, 'Cannot return to first document');
        await vscode.commands.executeCommand('matrixspy.compareFiles', sample, other);
        await waitFor(() => tab()?.input instanceof vscode.TabInputWebview, 'Comparison did not open');
        await pause(400);
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        await waitFor(() => !host.getFileDataCache().size, 'Closed document retained in cache');
        // Exercise the backup contract with real MAT bytes and the installed daemon.
        const tokenSource = new vscode.CancellationTokenSource();
        const token = tokenSource.token;
        const test = vscode.Uri.file(path.join(__dirname, 'restore.mat'));
        const backup = vscode.Uri.file(path.join(__dirname, 'recovery', 'backup'));
        const copy = vscode.Uri.file(path.join(__dirname, 'save-as.mat'));
        fs.copyFileSync(sample.fsPath, test.fsPath);
        const editDoc = await editor.openCustomDocument(test, {}, token);
        await editor.revertCustomDocument(editDoc, token);
        await editDoc.prepareEdit();
        editDoc.edit({ op: 'rename', oldName: 'demo', newName: 'recovered' }, 'rename');
        const saved = await editor.backupCustomDocument(editDoc, { destination: backup }, token);
        assert(fs.existsSync(backup.fsPath));
        editDoc.dispose();
        const restored = await editor.openCustomDocument(test, { backupId: saved.id }, token);
        await saved.delete();
        assert(!fs.existsSync(backup.fsPath));
        const python = host.getPythonBridge();
        restored.reset(await python.parseFile(restored.sourcePath), false);
        assert(restored.dirty);
        assert.deepEqual(restored.data.recovered.shape, [2, 3, 4]);
        fs.copyFileSync(other.fsPath, test.fsPath);
        await assert.rejects(editor.saveCustomDocument(restored, token), /changed on disk/);
        assert.deepEqual(fs.readFileSync(test.fsPath), fs.readFileSync(other.fsPath));
        await editor.saveCustomDocumentAs(restored, copy, token);
        assert.deepEqual((await api.parseMatFile(copy)).recovered.shape, [2, 3, 4]);
        await editor.revertCustomDocument(restored, token);
        assert.equal(restored.data.x, 42);
        assert(!restored.dirty);
        restored.dispose();
        tokenSource.dispose();
        output.backupRestoreConflictSaveAsRevert = true;
        output.passed = true;
    } catch (e) {
        output.error = String(e);
        output.stack = e.stack;
        throw e;
    } finally {
        fs.writeFileSync(path.join(__dirname, 'result.json'), JSON.stringify(output, null, 2));
    }
};
