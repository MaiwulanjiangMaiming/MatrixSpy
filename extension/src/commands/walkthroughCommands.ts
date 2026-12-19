import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { DependencyCheckResult, PythonBridge } from '../ipc/PythonBridge';
import { getUserMessage } from '../utils/errorHandler';

const execute = promisify(execFile);
const config = () => vscode.workspace.getConfiguration('matrixspy');
const configured = () => config().get<string>('pythonPath', 'python3');
const zh = () => vscode.env.language.startsWith('zh');
const t = (en: string, cn: string) => (zh() ? cn : en);

export async function testEnvironmentCommand(): Promise<DependencyCheckResult> {
    const result = await PythonBridge.checkDependencies(configured());
    const detail = result.pythonFound
        ? [
              result.pythonVersion,
              result.effectivePath,
              result.allDependenciesMet
                  ? t('All required packages found.', '必需依赖已就绪。')
                  : t('Missing ', '缺少 ') + result.missingPackages.join(', '),
              result.excel ? 'XLSX ✓' : t('XLSX requires openpyxl', 'XLSX 导出需要 openpyxl')
          ].join(' · ')
        : t(
              'Install Python 3.10+ and select the interpreter in MatrixSpy settings.',
              '请安装 Python 3.10 或更新版本，在 MatrixSpy 设置中选择解释器。'
          );
    if (result.allDependenciesMet) {
        void vscode.window.showInformationMessage(detail);
    } else {
        void vscode.window.showWarningMessage(detail);
    }
    return result;
}

let installing = false;
export async function installDepsCommand() {
    if (installing) {
        return;
    }
    const base = await PythonBridge.checkDependencies(configured());
    if (!base.effectivePath) {
        await testEnvironmentCommand();
        return;
    }
    const root = path.join(os.homedir(), '.matrixspy-venv');
    const python = path.join(root, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
    const choices = [
        {
            label: t('Install in a dedicated environment', '安装到独立环境'),
            description: root,
            detail: base.effectivePath,
            venv: true
        },
        {
            label: t('Install in the detected interpreter', '安装到检测到的解释器'),
            description: base.effectivePath,
            venv: false
        }
    ];
    const pick = await vscode.window.showQuickPick(choices, { placeHolder: 'numpy · scipy · h5py · openpyxl' });
    if (!pick || installing) {
        return;
    }
    installing = true;
    const interpreter = pick.venv ? python : base.effectivePath;
    try {
        await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: 'MatrixSpy' },
            async (progress) => {
                const options = { cwd: os.homedir(), windowsHide: true, maxBuffer: 1024 * 1024 * 8 };
                if (pick.venv && !fs.existsSync(python)) {
                    progress.report({ message: t('Creating Python environment…', '正在创建 Python 环境…') });
                    await execute(base.effectivePath!, ['-m', 'venv', root], options);
                }
                progress.report({ message: t('Installing packages…', '正在安装依赖…') });
                await execute(
                    interpreter,
                    [
                        '-m',
                        'pip',
                        'install',
                        '--disable-pip-version-check',
                        '--no-input',
                        'numpy',
                        'scipy',
                        'h5py',
                        'openpyxl'
                    ],
                    options
                );
                const checked = await PythonBridge.probe(interpreter);
                if (!checked?.allDependenciesMet || !checked.excel) {
                    throw new Error('Python package verification failed.');
                }
                const scope = vscode.workspace.workspaceFolders?.length
                    ? vscode.ConfigurationTarget.Workspace
                    : vscode.ConfigurationTarget.Global;
                await config().update('pythonPath', interpreter, scope);
            }
        );
        void vscode.window.showInformationMessage(t('MatrixSpy verified ', 'MatrixSpy 验证通过 ') + interpreter);
    } catch (e) {
        void vscode.window.showErrorMessage('MatrixSpy · ' + getUserMessage(e).slice(-1200));
    } finally {
        installing = false;
    }
}

export async function showSetupWizard() {
    const env = await PythonBridge.checkDependencies(configured());
    const choice = await vscode.window.showQuickPick(
        [
            {
                label: t('Test Python environment', '检查 Python 环境'),
                description: env.effectivePath ?? configured(),
                action: 'testEnvironment'
            },
            {
                label: t('Choose interpreter in Settings', '在设置中选择解释器'),
                description: configured(),
                action: 'settings'
            },
            {
                label: t('Install packages', '安装依赖'),
                description: env.missingPackages.join(', '),
                action: 'installDeps'
            },
            { label: t('Open MAT file', '打开 MAT 文件'), action: 'openFile' },
            { label: t('Getting started', '使用指南'), action: 'showWelcome' }
        ],
        { title: 'MatrixSpy · ' + (env.allDependenciesMet ? 'Python ✓' : t('Setup', '设置')) }
    );
    if (!choice) {
        return;
    }
    if (choice.action === 'settings') {
        return vscode.commands.executeCommand('workbench.action.openSettings', 'matrixspy.pythonPath');
    }
    return vscode.commands.executeCommand('matrixspy.' + choice.action);
}
