/*
Author: Maiwulanjiang Maiming
        Peking University, Institute of Medical Technology
        mawlan.momin@gmail.com
*/

import * as vscode from 'vscode';
import * as path from 'path';
import { PythonBridge } from '../ipc/PythonBridge';
import { updateTreeData, updateCurrentWebviewPanel, clearCurrentWebviewPanelIfMatching, cacheFileData, updateStatusBar, sendTelemetry, addRecentFile } from '../extension';
import { getHtml } from '../webview/html';
import type { WebviewToExtension, ExtensionToWebview } from '../types/messages';
import type { MatFileData } from '../types';

/** A single reversible edit to a MAT document. */
interface MatEdit {
    label: string;
    undo(): void;
    redo(): void;
}

/**
 * CustomDocument for MAT files. Tracks the in-memory variable tree and
 * edit history so VS Code can manage save/revert/undo/redo.
 */
export class MatEditableDocument implements vscode.CustomDocument {
    private readonly _onDidChange = new vscode.EventEmitter<vscode.CustomDocumentEditEvent<MatEditableDocument>>();
    readonly onDidChange = this._onDidChange.event;

    private _edits: MatEdit[] = [];
    private _editIndex = -1;

    constructor(
        readonly uri: vscode.Uri,
        private _data: MatFileData,
        private readonly _isDirty = false
    ) {}

    get data(): MatFileData { return this._data; }

    get filePath(): string { return this.uri.fsPath; }

    /** Update the data in-place (e.g. after reload). Resets edit history. */
    setData(data: MatFileData): void {
        this._data = data;
        this._edits = [];
        this._editIndex = -1;
    }

    private fireEdit(edit: MatEdit): void {
        // Truncate any redo history.
        this._edits = this._edits.slice(0, this._editIndex + 1);
        this._edits.push(edit);
        this._editIndex++;

        this._onDidChange.fire({
            document: this,
            undo: () => this.undo(),
            redo: () => this.redo(),
            label: edit.label
        });
    }

    private undo(): void {
        if (this._editIndex < 0) { return; }
        const edit = this._edits[this._editIndex];
        edit.undo();
        this._editIndex--;
    }

    private redo(): void {
        if (this._editIndex >= this._edits.length - 1) { return; }
        this._editIndex++;
        const edit = this._edits[this._editIndex];
        edit.redo();
    }

    /** Rename a top-level variable. */
    renameVariable(oldName: string, newName: string): boolean {
        if (oldName === newName || !(oldName in this._data) || newName in this._data) {
            return false;
        }
        const value = this._data[oldName];
        const apply = () => {
            delete (this._data as any)[oldName];
            (this._data as any)[newName] = value;
        };
        const revert = () => {
            delete (this._data as any)[newName];
            (this._data as any)[oldName] = value;
        };
        apply();
        this.fireEdit({ label: `Rename ${oldName} → ${newName}`, undo: revert, redo: apply });
        return true;
    }

    /** Delete a top-level variable. */
    deleteVariable(name: string): boolean {
        if (!(name in this._data)) { return false; }
        const value = this._data[name];
        const apply = () => { delete (this._data as any)[name]; };
        const revert = () => { (this._data as any)[name] = value; };
        apply();
        this.fireEdit({ label: `Delete ${name}`, undo: revert, redo: apply });
        return true;
    }

    /** Add a new top-level variable. */
    addVariable(name: string, value: any): boolean {
        if (name in this._data) { return false; }
        const apply = () => { (this._data as any)[name] = value; };
        const revert = () => { delete (this._data as any)[name]; };
        apply();
        this.fireEdit({ label: `Add ${name}`, undo: revert, redo: apply });
        return true;
    }

    dispose(): void {
        this._onDidChange.dispose();
    }
}

export class MatFileEditorProvider implements vscode.CustomEditorProvider<MatEditableDocument> {
    /**
     * Per-document message listeners.
     *
     * VS Code calls `resolveCustomEditor` once per opened MAT file. Previously
     * we stored a single `messageListenerDisposable` and disposed it before
     * registering a new one, which meant only the most recently opened file
     * could receive messages from its webview — older tabs silently dropped
     * slice requests and selection updates. Keying by document URI ensures
     * every open editor keeps its own listener for its lifetime.
     */
    private readonly messageListeners = new Map<string, vscode.Disposable>();

    /** Track open documents by file path so commands can find the active one. */
    private static readonly documents = new Map<string, MatEditableDocument>();

    private readonly _onDidChangeCustomDocument = new vscode.EventEmitter<vscode.CustomDocumentEditEvent<MatEditableDocument>>();
    readonly onDidChangeCustomDocument = this._onDidChangeCustomDocument.event;

    constructor(
        private readonly context: vscode.ExtensionContext,
        private readonly pythonBridge: PythonBridge
    ) {
        this.context.subscriptions.push(this);
    }

    public dispose(): void {
        for (const disposable of this.messageListeners.values()) {
            disposable.dispose();
        }
        this.messageListeners.clear();
    }

    /** Get the open document for a file path, if any. */
    static getDocument(filePath: string): MatEditableDocument | undefined {
        return MatFileEditorProvider.documents.get(filePath);
    }

    public async openCustomDocument(
        uri: vscode.Uri,
        _openContext: vscode.CustomDocumentOpenContext,
        _token: vscode.CancellationToken
    ): Promise<MatEditableDocument> {
        // Pre-populate with cached data if available; the actual parse happens
        // in resolveCustomEditor. This keeps openCustomDocument fast.
        const cached = cacheFileData(uri.fsPath);
        const doc = new MatEditableDocument(uri, cached || {});
        MatFileEditorProvider.documents.set(uri.fsPath, doc);

        doc.onDidChange((e) => {
            this._onDidChangeCustomDocument.fire(e);
        });

        return doc;
    }

    public async resolveCustomEditor(
        document: MatEditableDocument,
        webviewPanel: vscode.WebviewPanel,
        _token: vscode.CancellationToken
    ): Promise<void> {
        const filePath = document.uri.fsPath;
        updateCurrentWebviewPanel(webviewPanel);
        addRecentFile(this.context, filePath);

        webviewPanel.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(this.context.extensionUri, 'webview-dist'),
                this.context.extensionUri
            ]
        };

        const version = this.context.extension.packageJSON.version || '1.3.17';
        webviewPanel.webview.html = getHtml(version);

        const loadingMsg: ExtensionToWebview = { command: 'loadingStart', message: 'Loading file...' };
        webviewPanel.webview.postMessage(loadingMsg);

        // Dispose any previous listener for this document (e.g. when the
        // same file is reopened after being closed) before registering a
        // fresh one. Other documents' listeners are left untouched.
        const existing = this.messageListeners.get(filePath);
        if (existing) {
            existing.dispose();
            this.messageListeners.delete(filePath);
        }
        const listener = webviewPanel.webview.onDidReceiveMessage(
            this.createMessageHandler(filePath, webviewPanel)
        );
        this.messageListeners.set(filePath, listener);

        webviewPanel.onDidDispose(() => {
            const l = this.messageListeners.get(filePath);
            if (l) {
                l.dispose();
                this.messageListeners.delete(filePath);
            }
            MatFileEditorProvider.documents.delete(filePath);
            // Only clear the global active-panel pointer if this panel is
            // still the one registered as active. Otherwise we'd clobber a
            // newer panel that has since become active.
            clearCurrentWebviewPanelIfMatching(webviewPanel);
        });

        // Track this panel as active while it's visible.
        webviewPanel.onDidChangeViewState(() => {
            if (webviewPanel.active) {
                updateCurrentWebviewPanel(webviewPanel);
                // Restore sidebar tree and status bar from cache so they
                // reflect the now-active file, not the previously-active one.
                const cachedData = cacheFileData(filePath);
                if (cachedData) {
                    updateTreeData(cachedData);
                    const fileName = path.basename(filePath);
                    const varCount = Object.keys(cachedData).length;
                    updateStatusBar(fileName, varCount, null, null);
                }
            }
        });

        await this.handleLoadFile(filePath, webviewPanel, document);
    }

    // --- CustomEditorProvider save/revert/backup ---

    public async saveCustomDocument(
        document: MatEditableDocument,
        _cancellation: vscode.CancellationToken
    ): Promise<void> {
        const result = await this.pythonBridge.saveFile(document.filePath, document.data);
        if (!result.success) {
            throw new Error(result.error || 'Failed to save MAT file');
        }
        // Update the cache so subsequent reads reflect the saved state.
        cacheFileData(document.filePath, document.data);
    }

    public async saveCustomDocumentAs(
        document: MatEditableDocument,
        destination: vscode.Uri,
        _cancellation: vscode.CancellationToken
    ): Promise<void> {
        const result = await this.pythonBridge.saveFile(destination.fsPath, document.data);
        if (!result.success) {
            throw new Error(result.error || 'Failed to save MAT file');
        }
    }

    public async revertCustomDocument(
        document: MatEditableDocument,
        _cancellation: vscode.CancellationToken
    ): Promise<void> {
        // Reload from disk.
        const result = await this.pythonBridge.parseFile(document.filePath);
        if (result.success && result.data) {
            document.setData(result.data);
            cacheFileData(document.filePath, result.data);
            updateTreeData(result.data);
        }
    }

    public async backupCustomDocument(
        document: MatEditableDocument,
        context: vscode.CustomDocumentBackupContext,
        _cancellation: vscode.CancellationToken
    ): Promise<vscode.CustomDocumentBackup> {
        // Write a backup to a temp file so VS Code can restore on hot-exit.
        const backupPath = path.join(context.destination.fsPath, 'backup.mat');
        await this.pythonBridge.saveFile(backupPath, document.data);
        return {
            id: document.uri.toString(),
            delete: () => {
                try { require('fs').unlinkSync(backupPath); } catch { /* ignore */ }
            }
        };
    }

    /**
     * Post a message to a webview panel that may have been disposed while an
     * async operation (slice load, file parse) was in flight. Posting to a
     * disposed webview must never throw or leave unhandled rejections.
     */
    private safePostMessage(webviewPanel: vscode.WebviewPanel, message: unknown): void {
        try {
            const p = webviewPanel.webview.postMessage(message);
            if (p && typeof p.then === 'function') {
                p.then(undefined, () => { /* panel disposed */ });
            }
        } catch {
            // panel already disposed
        }
    }

    private createMessageHandler(filePath: string, webviewPanel: vscode.WebviewPanel) {
        return async (message: WebviewToExtension) => {
            if (message.command === 'loadSlice') {
                try {
                    const sliceResult = await this.pythonBridge.loadSlice(
                        filePath,
                        message.variableName!,
                        message.axis!,
                        message.index!
                    );

                    this.safePostMessage(webviewPanel, {
                        command: 'sliceLoaded',
                        variableName: message.variableName,
                        success: sliceResult.success,
                        data: sliceResult.success ? sliceResult.data : null,
                        error: sliceResult.success ? null : sliceResult.error
                    });
                } catch (error) {
                    // Normalize error to a string. PythonBridge.loadSlice can
                    // throw an AppError (plain object) which is not an
                    // instance of Error — String() would produce "[object Object]".
                    const errMsg = (error && typeof error === 'object' && 'message' in error)
                        ? (error as any).message
                        : error instanceof Error
                            ? error.message
                            : String(error);
                    this.safePostMessage(webviewPanel, {
                        command: 'sliceLoaded',
                        variableName: message.variableName,
                        success: false,
                        data: null,
                        error: errMsg
                    });
                }
            } else if (message.command === 'openExternal' && message.url) {
                try {
                    const url = message.url;
                    if (/^https?:/i.test(url)) {
                        await vscode.env.openExternal(vscode.Uri.parse(url));
                    }
                } catch {
                    // ignore malformed URLs
                }
            } else if (message.command === 'variableSelected' && message.variableName) {
                const fileName = path.basename(filePath);
                const cachedData = cacheFileData(filePath);
                const varCount = cachedData ? Object.keys(cachedData).length : 0;
                updateStatusBar(fileName, varCount, message.variableName, message.varInfo || null);
                const varInfo = message.varInfo || {};
                sendTelemetry('variableSelected', {
                    ndim: String(varInfo.shape?.length ?? 0),
                    dtype: varInfo.dtype || 'unknown'
                });
            } else if (message.command === 'exportData') {
                // The webview toolbar Export button delegates to the unified
                // export command. Ensure this panel is the active one so the
                // command's getActiveMatFilePath() resolves to this document.
                webviewPanel.reveal(vscode.ViewColumn.Active, false);
                vscode.commands.executeCommand('matrixspy.export');
            }
        };
    }

    private async handleLoadFile(filePath: string, webviewPanel: vscode.WebviewPanel, document?: MatEditableDocument, retryCount: number = 0) {
        const MAX_RETRIES = 3;

        try {
            // Progress callback is now passed per-call (keyed by requestId)
            // so two concurrent loads never deliver each other's events.
            const result = await this.pythonBridge.parseFile(filePath, (progress, stage) => {
                webviewPanel.webview.postMessage({ command: 'loadingProgress', progress, stage });
            });

            if (result.success && result.data) {
                cacheFileData(filePath, result.data);
                updateTreeData(result.data);
                if (document) {
                    document.setData(result.data);
                }
                const fileName = path.basename(filePath);
                const varCount = Object.keys(result.data).length;
                updateStatusBar(fileName, varCount, null, null);
                vscode.commands.executeCommand('setContext', 'matrixspy:hasActiveFile', true);
                sendTelemetry('fileLoaded', {
                    fileVersion: result.version || 'unknown',
                    variableCount: String(varCount)
                });
            }

            this.safePostMessage(webviewPanel, {
                command: 'fileLoaded',
                data: result,
                customColormaps: vscode.workspace.getConfiguration('matrixspy').get<Record<string, number[][]>>('customColormaps', {})
            });
        } catch (error) {
            const errorMsg = error instanceof Error ? error.message : String(error);
            const isRetryable = (error instanceof Error && error.message.includes('timeout')) ||
                (error && typeof error === 'object' && 'retryable' in error && (error as any).retryable);
            sendTelemetry('error', { errorCode: errorMsg.substring(0, 100) });

            this.safePostMessage(webviewPanel, {
                command: 'error',
                error: errorMsg,
                retryable: isRetryable && retryCount < MAX_RETRIES
            });

            if (isRetryable && retryCount < MAX_RETRIES) {
                const delay = 2000 * Math.pow(2, retryCount);
                await new Promise(resolve => setTimeout(resolve, delay));
                await this.handleLoadFile(filePath, webviewPanel, document, retryCount + 1);
            }
        }
    }
}
