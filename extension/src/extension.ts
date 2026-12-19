import * as path from 'path';
import * as vscode from 'vscode';
import { MatFileEditorProvider } from './providers/CustomEditorProvider';
import { MatEditableDocument, stale } from './providers/MatEditableDocument';
import { MatVariableTreeDataProvider, MatTreeItem, summary } from './providers/MatVariableTreeDataProvider';
import { PythonBridge } from './ipc/PythonBridge';
import { openFileCommand } from './commands/openFile';
import { exportCommand } from './commands/exportData';
import { generateCodeCommand } from './commands/generateCode';
import { installDepsCommand, showSetupWizard, testEnvironmentCommand } from './commands/walkthroughCommands';
import { compareFilesCommand } from './commands/compareFiles';
import { DocumentContext, MatEdit, MatFileData } from './types';
import { getUserMessage } from './utils/errorHandler';
import { validVariableName } from './utils/fileContext';

const recentKey = 'matrixspy.recentFiles';
let provider: MatFileEditorProvider | undefined;
let bridge: PythonBridge | undefined;
const t = (en: string, cn: string) => (vscode.env.language.startsWith('zh') ? cn : en);

export function getDocumentContext(file: string): DocumentContext | undefined {
    const doc = provider?.getDocument(file);
    if (doc?.data) {
        return { revision: doc.revision, dirty: doc.dirty, fingerprint: doc.fingerprint, view: doc.view };
    }
}
export function getFileDataCache() {
    return provider?.cache ?? new Map<string, MatFileData>();
}
export function getPythonBridge() {
    return bridge;
}

export interface MatrixSpyAPI {
    parseMatFile(uri: vscode.Uri): Promise<MatFileData>;
    openMatFile(uri: vscode.Uri): Promise<void>;
}

async function change(editor: MatFileEditorProvider, kind: MatEdit['op'], item?: MatTreeItem) {
    const doc = editor.active;
    if (!doc?.data) {
        throw new Error(t('Open a MAT file first.', '请先打开 MAT 文件。'));
    }
    const { revision, data } = doc;
    const context = item?.metadata;
    if (context && (context.filePath !== doc.filePath || context.revision !== revision)) {
        throw new Error(stale);
    }
    let key = context?.path;
    if (kind !== 'add') {
        key ??= await vscode.window.showQuickPick(Object.keys(data).sort(), {
            placeHolder: path.basename(doc.filePath)
        });
        if (!key) {
            return;
        }
        if (!Object.prototype.hasOwnProperty.call(data, key)) {
            throw new Error('Select a top-level variable.');
        }
    }
    if (kind === 'delete') {
        const ok = t('Delete', '删除');
        if (
            (await vscode.window.showWarningMessage(
                t('Delete ', '删除 ') + key + ' · ' + path.basename(doc.filePath) + '?',
                { modal: true },
                ok
            )) === ok
        ) {
            await editor.edit(doc, revision, { op: 'delete', name: key! }, ok + ' ' + key);
        }
        return;
    }
    const name = await vscode.window.showInputBox({
        title: path.basename(doc.filePath),
        prompt: t('New MATLAB variable name', '新的 MATLAB 变量名'),
        value: kind === 'rename' ? key : '',
        validateInput(input) {
            if (!validVariableName(input)) {
                return t(
                    'Use 1–63 letters, digits or underscores. Start with a letter and avoid keywords.',
                    '请使用 1 到 63 个英文字母、数字或下划线，以字母开头，并避开关键字。'
                );
            }
            if (input !== key && Object.prototype.hasOwnProperty.call(data, input)) {
                return t('This name is in use.', '变量名已存在。');
            }
        }
    });
    if (!name || key === name) {
        return;
    }
    if (kind === 'rename') {
        await editor.edit(doc, revision, { op: 'rename', oldName: key!, newName: name }, key + ' → ' + name);
    } else {
        const choice = await vscode.window.showQuickPick(
            [
                { label: t('Scalar zero', '标量零'), value: 0 },
                { label: t('Empty text', '空文本'), value: '' },
                {
                    label: t('1 × 1 zero matrix', '1 × 1 零矩阵'),
                    value: { _type: 'ndarray', shape: [1, 1], dtype: 'float64', data: [[0]] }
                },
                { label: t('Empty structure', '空结构体'), value: { _type: 'struct' } }
            ],
            { placeHolder: name }
        );
        if (choice) {
            await editor.edit(doc, revision, { op: 'add', name, value: choice.value }, t('Add ', '添加 ') + name);
        }
    }
}

export function activate(context: vscode.ExtensionContext): MatrixSpyAPI {
    const python = (bridge = new PythonBridge(context));
    const tree = new MatVariableTreeDataProvider();
    const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    status.command = 'matrixspy.openFile';
    let lastActive: boolean | undefined;
    function sync(doc?: MatEditableDocument) {
        tree.setDocument(doc);
        const active = !!doc?.data;
        if (lastActive !== active) {
            lastActive = active;
            void vscode.commands.executeCommand('setContext', 'matrixspy:hasActiveFile', active);
        }
        if (!doc?.data) {
            status.hide();
            return;
        }
        const info = doc.selection?.info;
        const parts = [
            path.basename(doc.filePath),
            Object.keys(doc.data).length + t(' vars', ' 个变量'),
            doc.selection?.name,
            info?.shape?.join('×'),
            info?.dtype,
            info?.memory_mb ? info.memory_mb.toFixed(1) + ' MiB' : ''
        ].filter(Boolean);
        status.text = '$(symbol-array) ' + parts.join(' · ');
        status.tooltip = status.text.slice(16);
        status.show();
    }
    const recent = () => context.globalState.get<string[]>(recentKey, []);
    const editor = (provider = new MatFileEditorProvider(context, python, {
        sync,
        recent: (file) => {
            void context.globalState.update(recentKey, [file, ...recent().filter((p) => p !== file)].slice(0, 10));
        }
    }));
    context.subscriptions.push(
        editor,
        python,
        tree,
        status,
        vscode.window.registerCustomEditorProvider('matrixspy.matFile', editor, {
            webviewOptions: { retainContextWhenHidden: false },
            supportsMultipleEditorsPerDocument: false
        }),
        vscode.window.registerTreeDataProvider('matrixspyVariables', tree),
        vscode.window.tabGroups.onDidChangeTabs(() => editor.sync()),
        vscode.window.tabGroups.onDidChangeTabGroups(() => editor.sync()),
        vscode.workspace.onDidChangeConfiguration((e) => {
            if (e.affectsConfiguration('matrixspy.pythonPath')) {
                python.invalidateEnvironment();
            }
        })
    );
    const command = <Args extends unknown[]>(name: string, action: (...args: Args) => unknown) =>
        context.subscriptions.push(
            vscode.commands.registerCommand('matrixspy.' + name, async (...args: Args) => {
                try {
                    return await action(...args);
                } catch (error) {
                    if (!(error instanceof vscode.CancellationError)) {
                        void vscode.window.showErrorMessage('MatrixSpy · ' + getUserMessage(error));
                    }
                }
            })
        );
    command('openFile', openFileCommand);
    command('export', () => exportCommand());
    command('generateCode', () => generateCodeCommand());
    command('compareFiles', (uri?: vscode.Uri, other?: vscode.Uri) => compareFilesCommand(uri, other));
    command('refreshVariables', () => (editor.active ? editor.refresh(editor.active) : undefined));
    command('showVariable', (name: string, file: string, revision: number) =>
        editor.showVariable(file, revision, name)
    );
    command('installDeps', installDepsCommand);
    command('testEnvironment', testEnvironmentCommand);
    command('showSetupWizard', showSetupWizard);
    const welcome = () =>
        vscode.commands.executeCommand(
            'workbench.action.openWalkthrough',
            context.extension.id + '#matrixspy.welcome',
            false
        );
    command('showWelcome', welcome);
    command('resetWelcome', async () => {
        await context.globalState.update('matrixspy.welcomeShown', undefined);
        return welcome();
    });
    command('openRecent', async () => {
        const files = recent();
        if (!files.length) {
            return openFileCommand();
        }
        const choice = await vscode.window.showQuickPick(
            files.map((f) => ({ label: path.basename(f), description: f }))
        );
        if (choice) {
            await openFileCommand(vscode.Uri.file(choice.description));
        }
    });
    command('copySummary', async (item?: MatTreeItem) => {
        if (item?.metadata) {
            await vscode.env.clipboard.writeText(summary(item.metadata).text);
        }
    });
    for (const op of ['rename', 'delete', 'add'] as const) {
        command(op + 'Variable', (item?: MatTreeItem) => change(editor, op, item));
    }
    editor.sync();
    return {
        async parseMatFile(uri) {
            return (await python.parseFile(uri.fsPath)).data ?? {};
        },
        async openMatFile(uri) {
            await vscode.commands.executeCommand('vscode.openWith', uri, 'matrixspy.matFile');
        }
    };
}

export async function deactivate() {
    provider?.dispose();
    provider = undefined;
    await bridge?.dispose();
    bridge = undefined;
}
