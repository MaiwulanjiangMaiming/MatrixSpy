import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { PythonBridge } from '../ipc/PythonBridge';
import { getHtml } from '../webview/html';
import type { WebviewToExtension, ExtensionToWebview } from '../types/messages';
import { MatEdit } from '../types';
import { fileFingerprint, getActiveMatFilePath } from '../utils/fileContext';
import { getUserMessage } from '../utils/errorHandler';
import { MatEditableDocument, conflict, stale } from './MatEditableDocument';

interface Editor {
    panel: vscode.WebviewPanel;
    controller: AbortController;
    loading?: Promise<void>;
    ready: boolean;
}

interface Host {
    sync: (document: MatEditableDocument | undefined) => void;
    recent: (filePath: string) => void;
}

function send(editor: Editor, message: ExtensionToWebview) {
    if (editor.controller.signal.aborted || !editor.ready) {
        return;
    }
    try {
        void Promise.resolve(editor.panel.webview.postMessage(message)).catch(() => undefined);
    } catch {
        /* A panel can be destroyed during delivery. */
    }
}

export class MatFileEditorProvider implements vscode.CustomEditorProvider<MatEditableDocument> {
    private readonly documents = new Map<string, MatEditableDocument>();
    private readonly editors = new Map<MatEditableDocument, Editor>();
    private readonly changes = new vscode.EventEmitter<vscode.CustomDocumentEditEvent<MatEditableDocument>>();
    readonly onDidChangeCustomDocument = this.changes.event;
    readonly cache = new Map<string, NonNullable<MatEditableDocument['data']>>();

    constructor(
        private readonly context: vscode.ExtensionContext,
        private readonly bridge: PythonBridge,
        private readonly host: Host
    ) {}

    getDocument(file: string) {
        return this.documents.get(file);
    }
    get active() {
        return this.documents.get(getActiveMatFilePath() ?? '');
    }
    sync() {
        this.host.sync(this.active);
    }

    async openCustomDocument(
        uri: vscode.Uri,
        context: vscode.CustomDocumentOpenContext,
        token: vscode.CancellationToken
    ): Promise<MatEditableDocument> {
        if (uri.scheme !== 'file' && uri.scheme !== 'vscode-remote') {
            throw new Error('Open a local MAT file.');
        }
        const file = uri.fsPath;
        const document = new MatEditableDocument(
            uri,
            (p) => this.bridge.closeFile(p),
            () => {
                this.editors.get(document)?.controller.abort();
                this.editors.delete(document);
                if (this.documents.get(file) === document) {
                    this.documents.delete(file);
                    this.cache.delete(file);
                    this.sync();
                }
            }
        );
        try {
            if (context.backupId) {
                await document.restore(context.backupId);
            }
            if (token.isCancellationRequested) {
                throw new vscode.CancellationError();
            }
        } catch (e) {
            document.dispose();
            throw e;
        }
        this.documents.set(file, document);
        document.onDidUpdate(() => {
            this.cache.set(file, document.data!);
            const editor = this.editors.get(document);
            if (editor) {
                this.display(document, editor);
            }
            if (this.active === document) {
                this.sync();
            }
        });
        return document;
    }

    private display(doc: MatEditableDocument, editor: Editor) {
        send(editor, {
            command: 'fileLoaded',
            revision: doc.revision,
            data: {
                success: true,
                data: doc.data,
                version: doc.version,
                file_path: doc.filePath,
                metadata: doc.metadata,
                fingerprint: doc.fingerprint
            },
            customColormaps: vscode.workspace.getConfiguration('matrixspy').get('customColormaps', {})
        });
    }

    async resolveCustomEditor(
        doc: MatEditableDocument,
        panel: vscode.WebviewPanel,
        token: vscode.CancellationToken
    ) {
        const editor: Editor = { panel, controller: new AbortController(), ready: false };
        this.editors.get(doc)?.controller.abort();
        this.editors.set(doc, editor);
        this.host.recent(doc.filePath);
        panel.webview.options = { enableScripts: true, localResourceRoots: [] };
        const listeners = [
            panel.webview.onDidReceiveMessage((m: WebviewToExtension) => {
                void this.receive(doc, editor, m).catch((error) =>
                    send(editor, { command: 'error', error: getUserMessage(error), retryable: true })
                );
            }),
            panel.onDidChangeViewState(() => this.sync()),
            token.onCancellationRequested(() => editor.controller.abort())
        ];
        panel.onDidDispose(() => {
            listeners.forEach((l) => l.dispose());
            editor.controller.abort();
            if (this.editors.get(doc) === editor) {
                this.editors.delete(doc);
            }
            this.sync();
        });
        panel.webview.html = getHtml(this.context.extension.packageJSON.version);
        this.sync();
        if (!doc.data) {
            await this.load(doc, editor);
        }
    }

    private load(doc: MatEditableDocument, editor: Editor): Promise<void> {
        if (editor.loading) {
            return editor.loading;
        }
        editor.loading = this.reload(doc, false, editor)
            .catch((error) => {
                send(editor, { command: 'error', error: getUserMessage(error), retryable: true });
            })
            .finally(() => {
                editor.loading = undefined;
            });
        return editor.loading;
    }

    private reload(doc: MatEditableDocument, disk: boolean, editor?: Editor, token?: vscode.CancellationToken) {
        const revision = doc.revision;
        return doc.run(async () => {
            if (token?.isCancellationRequested || doc.revision !== revision) {
                throw new vscode.CancellationError();
            }
            const source = disk ? doc.filePath : doc.sourcePath;
            const result = await this.bridge.parseFile(
                source,
                (progress, stage) => {
                    if (editor && !doc.data) {
                        send(editor, { command: 'loadingProgress', progress, stage });
                    }
                },
                editor?.controller.signal
            );
            if (doc.disposed || token?.isCancellationRequested || editor?.controller.signal.aborted) {
                throw new vscode.CancellationError();
            }
            if (doc.revision !== revision || result.fingerprint !== fileFingerprint(source)) {
                throw new Error(conflict);
            }
            doc.reset(result, disk);
        });
    }

    async refresh(doc: MatEditableDocument) {
        if (doc.dirty) {
            const rev = doc.revision;
            const answer = await vscode.window.showWarningMessage(
                'This document has edits. Reload discards them.',
                { modal: true },
                'Save As…',
                'Reload'
            );
            if (!answer || this.active !== doc || rev !== doc.revision) {
                return;
            }
            await vscode.commands.executeCommand(
                answer === 'Reload' ? 'workbench.action.files.revert' : 'workbench.action.files.saveAs'
            );
            return;
        }
        return this.reload(doc, true, this.editors.get(doc));
    }

    showVariable(file: string, revision: number, variableName: string) {
        const doc = this.active;
        if (!doc || doc.filePath !== file || doc.revision !== revision) {
            return;
        }
        const editor = this.editors.get(doc);
        if (editor) {
            send(editor, { command: 'showVariable', variableName });
        }
    }

    private async receive(doc: MatEditableDocument, editor: Editor, m: WebviewToExtension) {
        const signal = editor.controller.signal;
        if (!m || signal.aborted) {
            return;
        }
        if (m.command === 'ready') {
            editor.ready = true;
            if (doc.data) {
                this.display(doc, editor);
            } else {
                await this.load(doc, editor);
            }
            return;
        }
        if (m.command === 'openExternal') {
            if (
                /^https:\/\/(github\.com|marketplace\.visualstudio\.com)\//i.test(m.url) ||
                m.url ===
                    'https://mail.google.com/mail/?view=cm&fs=1&to=mawlan.momin@gmail.com&su=MatrixSpy%20Feedback'
            ) {
                await vscode.env.openExternal(vscode.Uri.parse(m.url));
            }
            return;
        }
        if (doc.revision !== m.revision || !doc.data) {
            return;
        }
        if (m.command === 'loadSlice' || m.command === 'loadStats') {
            try {
                const original = doc.originalName(m.variableName);
                if (m.command === 'loadStats') {
                    const result = await this.bridge.loadStats(
                        doc.sourcePath,
                        original,
                        doc.sourceFingerprint,
                        signal
                    );
                    send(editor, { ...m, command: 'statsLoaded', success: true, statistics: result.statistics });
                } else {
                    const result = await this.bridge.loadSlice(
                        doc.sourcePath,
                        original,
                        m.axis,
                        m.index,
                        { ...m, fingerprint: doc.sourceFingerprint },
                        signal
                    );
                    send(editor, { ...m, command: 'sliceLoaded', success: true, data: result.data });
                }
            } catch (e) {
                const error = getUserMessage(e);
                if (m.command === 'loadStats') {
                    send(editor, { ...m, command: 'statsLoaded', success: false, error });
                } else {
                    send(editor, { ...m, command: 'sliceLoaded', success: false, error });
                }
            }
            return;
        }
        if (m.command === 'variableSelected') {
            doc.selection = { name: m.variableName, info: m.varInfo };
            doc.view = m.view;
            if (doc === this.active) {
                this.sync();
            }
        } else if (m.command === 'exportData' && doc === this.active) {
            if (m.view) {
                doc.view = m.view;
            }
            await vscode.commands.executeCommand('matrixspy.export');
        }
    }

    edit(doc: MatEditableDocument, revision: number, operation: MatEdit, label: string) {
        return doc.run(async () => {
            const validate = () => {
                if (doc !== this.active || revision !== doc.revision) {
                    throw new Error(stale);
                }
            };
            validate();
            await doc.prepareEdit();
            validate();
            this.changes.fire(doc.edit(operation, label));
        });
    }

    private write(doc: MatEditableDocument, file: string, token: vscode.CancellationToken, save: boolean) {
        const dest = save ? undefined : fileFingerprint(file);
        const revision = doc.revision;
        return doc.run(async () => {
            const edits = doc.edits;
            if (token.isCancellationRequested || !doc.data || revision !== doc.revision) {
                throw new vscode.CancellationError();
            }
            if (
                !save &&
                [...this.documents.keys()].some((p) => p === file || (dest && fileFingerprint(p) === dest))
            ) {
                throw new Error('Choose a destination that is not already open.');
            }
            if (save && fileFingerprint(file) !== doc.fingerprint) {
                throw new Error(conflict);
            }
            const controller = new AbortController();
            const listener = token.onCancellationRequested(() => controller.abort());
            const result = await this.bridge
                .saveFile(
                    file,
                    {
                        source_path: doc.sourcePath,
                        fingerprint: doc.sourceFingerprint,
                        dest_fingerprint: save ? doc.fingerprint : dest!,
                        edits
                    },
                    controller.signal
                )
                .finally(() => listener.dispose());
            if (result.code === 'CANCELLED') {
                throw new vscode.CancellationError();
            }
            if (!result.success || !result.fingerprint) {
                throw new Error(result.error || 'MAT write failed.');
            }
            if (save) {
                doc.markSaved(edits, result.fingerprint);
            }
            return { fingerprint: doc.fingerprint, backupFingerprint: result.fingerprint };
        });
    }

    async saveCustomDocument(doc: MatEditableDocument, token: vscode.CancellationToken) {
        await this.write(doc, doc.filePath, token, true);
    }

    async saveCustomDocumentAs(doc: MatEditableDocument, uri: vscode.Uri, token: vscode.CancellationToken) {
        await this.write(doc, uri.fsPath, token, uri.fsPath === doc.filePath);
    }

    revertCustomDocument(doc: MatEditableDocument, token: vscode.CancellationToken) {
        return this.reload(doc, true, undefined, token);
    }

    async backupCustomDocument(
        doc: MatEditableDocument,
        context: vscode.CustomDocumentBackupContext,
        token: vscode.CancellationToken
    ): Promise<vscode.CustomDocumentBackup> {
        const backup = context.destination.fsPath;
        await fs.promises.mkdir(path.dirname(backup), { recursive: true });
        const versions = await this.write(doc, backup, token, false);
        return {
            id: JSON.stringify({ backup, target: doc.filePath, ...versions }),
            delete: async () => {
                if (fileFingerprint(backup) === versions.backupFingerprint) {
                    await fs.promises.unlink(backup);
                }
            }
        };
    }

    dispose() {
        for (const doc of this.documents.values()) {
            doc.dispose();
        }
        this.changes.dispose();
    }
}
