import * as path from 'path';
import * as vscode from 'vscode';
import { getDocumentContext, getFileDataCache, getPythonBridge } from '../extension';
import type { MatVariable, ViewState } from '../types';
import { getUserMessage } from '../utils/errorHandler';
import { fileFingerprint, getActiveFileData } from '../utils/fileContext';
import { palettes } from '../webview/colorMaps';

const tr = (en: string, zh: string) => (vscode.env?.language?.startsWith('zh') ? zh : en);

type ExportFormat = 'csv' | 'json' | 'npy' | 'png' | 'hdf5' | 'xlsx';

interface VariableChoice extends vscode.QuickPickItem {
    variable: string;
    view?: ViewState;
}

const formats: (vscode.QuickPickItem & { format: ExportFormat; metadata?: boolean })[] = [
    {
        label: 'CSV',
        description: tr('Numeric rows and columns, or one plane', '数值表格或单个平面'),
        format: 'csv'
    },
    {
        label: 'JSON',
        description: tr(
            'Complete values • large integers as decimal strings',
            '完整数据 · 大整数按十进制字符串保留'
        ),
        format: 'json'
    },
    {
        label: tr('JSON metadata', 'JSON 元数据'),
        description: tr('Types and shapes only • no values', '仅类型和形状'),
        format: 'json',
        metadata: true
    },
    {
        label: 'NumPy (NPY)',
        description: tr('Original dtype, shape and complex values', '原始数据类型、形状和复数值'),
        format: 'npy'
    },
    {
        label: 'PNG',
        description: tr('Rendered image • window and complex display mode', '按窗位、窗宽和复数模式渲染'),
        format: 'png'
    },
    {
        label: 'HDF5',
        description: tr('Numeric array in logical dimension order', '按逻辑维度顺序保存数值数组'),
        format: 'hdf5'
    },
    {
        label: 'Excel (XLSX)',
        description: tr('One table • high precision numbers as text', '单张表格 · 高精度数值保存为文本'),
        format: 'xlsx'
    }
];

function describe(value: MatVariable): string {
    if (!value || typeof value !== 'object') {
        return typeof value;
    }
    return [(value.original_shape ?? value.shape)?.join('×'), value.dtype ?? value._type]
        .filter(Boolean)
        .join(' ');
}

function describePlane(view: ViewState, image: boolean): string {
    const axes = view.axes ?? [0, 1];
    const parts = ['axes ' + axes.map((n) => n + 1).join('×')];
    view.indices?.forEach((n, i) => {
        if (!axes.includes(i)) {
            parts.push('dim ' + (i + 1) + '=' + (n + 1));
        }
    });
    if (view.region) {
        parts.push('region ' + view.region[2] + '×' + view.region[3]);
    }
    if (view.transform && view.transform !== 'none') {
        parts.push(view.transform.toUpperCase());
    }
    if (image) {
        parts.push(view.mode || 'real', view.colormap || 'grayscale');
        if (view.logMode) {
            parts.push('log');
        }
        if (view.window) {
            parts.push('window ' + view.window.join('…'));
        }
    } else {
        parts.push(tr('native values', '原始精度数值'));
    }
    return parts.join(' • ');
}

async function choosePlane(name: string, value: MatVariable, image: boolean): Promise<ViewState | undefined> {
    const shape = value?.original_shape ?? value?.shape ?? [];
    const view: ViewState = { variableName: name, axes: [0, 1] };
    if (shape.length > 2) {
        const fixed = shape.slice(2);
        const indices = await vscode.window.showInputBox({
            prompt: tr(
                'Choose one index per dimension after the first two (MATLAB 1-based)',
                '输入第三维及以后各维的索引（MATLAB 从 1 开始）'
            ),
            placeHolder: fixed.map((n) => '1…' + n).join(', '),
            value: fixed.map(() => '1').join(', '),
            validateInput: (text) => {
                const items = text.split(',').map((v) => v.trim());
                return items.length === fixed.length &&
                    items.every((s, i) => /^\d+$/.test(s) && +s >= 1 && +s <= fixed[i])
                    ? null
                    : tr(
                          'Enter one in-range integer per dimension, separated by commas.',
                          '每维输入一个范围内的整数，使用英文逗号分隔。'
                      );
            }
        });
        if (indices === undefined) {
            return undefined;
        }
        view.indices = [0, 0, ...indices.split(',').map((s) => +s - 1)];
    }
    if (image) {
        if (value?.complex || value?.dtype?.startsWith('complex')) {
            const modes = ['magnitude', 'phase', 'real', 'imag'] as const;
            const mode = await vscode.window.showQuickPick(
                modes.map((label) => ({ label })),
                { placeHolder: tr('Complex image component', '选择复数图像分量') }
            );
            if (!mode) {
                return undefined;
            }
            view.mode = mode.label;
        }
        const window = await vscode.window.showInputBox({
            prompt: tr(
                'Grayscale window (min, max). Leave blank for the full finite range.',
                '灰度范围（最小值, 最大值）。留空使用全部有限值范围。'
            ),
            validateInput: (text) => {
                if (!text.trim()) {
                    return null;
                }
                const limits = text.split(',');
                return limits.length === 2 &&
                    limits.every((s) => s.trim() && Number.isFinite(+s)) &&
                    +limits[0] < +limits[1]
                    ? null
                    : tr(
                          'Enter two finite numbers in increasing order.',
                          '输入两个有限数，第二个数须大于第一个。'
                      );
            }
        });
        if (window === undefined) {
            return undefined;
        }
        if (window.trim()) {
            view.window = window.split(',').map(Number);
        }
    }
    return view;
}

/** Never consume a preview as the original data, even for small variables. */
export async function exportCommand(presetFormat?: ExportFormat): Promise<void> {
    try {
        const active = getActiveFileData(getFileDataCache());
        if (!active) {
            throw new Error(tr('Open a MAT file to export data.', '请先打开 MAT 文件。'));
        }
        const { filePath, data } = active;
        const context = getDocumentContext(filePath);
        if (!context || context.dirty) {
            throw new Error(tr('Save pending changes before exporting.', '请先保存编辑，再导出数据。'));
        }
        const bridge = getPythonBridge();
        if (!bridge) {
            throw new Error(
                tr(
                    'Python is not ready. Run MatrixSpy: Test Environment.',
                    'Python 环境未就绪，请运行 MatrixSpy 的环境测试。'
                )
            );
        }
        const title = path.basename(filePath) + tr(' • revision ', ' · 版本 ') + context.revision;
        const choice = presetFormat
            ? formats.find((f) => f.format === presetFormat)
            : await vscode.window.showQuickPick(formats, {
                  title,
                  placeHolder: tr('Choose export format', '选择导出格式')
              });
        if (!choice) {
            return;
        }
        const { format, metadata } = choice;
        const variables: VariableChoice[] = Object.keys(data).map((variable) => ({
            label: variable,
            variable,
            description: describe(data[variable])
        }));
        if (format === 'json') {
            variables.unshift({ label: tr('All variables', '全部变量'), variable: '' });
        }
        const current = context.view;
        if (current?.variableName && current.axes && !metadata) {
            variables.unshift({
                label: tr('Current plane • ', '当前平面 · ') + current.variableName,
                variable: current.variableName,
                view: current,
                description: describePlane(current, format === 'png')
            });
        }
        const item = await vscode.window.showQuickPick(variables, {
            title,
            placeHolder: tr('Choose variable and range', '选择变量和范围')
        });
        if (!item) {
            return;
        }
        const variable = item.variable;
        let view = item.view;
        const value = data[variable];
        const shape = value?.original_shape ?? value?.shape ?? [];
        if (!view && (format === 'png' || (['csv', 'xlsx'].includes(format) && shape.length > 2))) {
            view = await choosePlane(variable, value, format === 'png');
            if (!view) {
                return;
            }
        }
        const ext = format === 'hdf5' ? 'h5' : format;
        const stem =
            (variable || 'data').replace(/[^\w.-]/g, '_') + (metadata ? '-metadata' : view ? '-plane' : '');
        const destination = await vscode.window.showSaveDialog({
            title: title + ' • ' + choice.label,
            filters: { [choice.label]: [ext] },
            defaultUri: vscode.Uri.file(path.join(path.dirname(filePath), stem + '.' + ext))
        });
        if (!destination) {
            return;
        }
        if (/\.mat[. ]*$/i.test(destination.fsPath)) {
            throw new Error(
                tr(
                    'Export cannot replace a MAT file. Choose another extension.',
                    '导出不能覆盖 MAT 文件，请使用对应格式的扩展名。'
                )
            );
        }
        const destinationVersion = fileFingerprint(destination.fsPath);
        for (const openFile of getFileDataCache().keys()) {
            if (
                destination.fsPath === openFile ||
                (destinationVersion && fileFingerprint(openFile) === destinationVersion)
            ) {
                throw new Error(
                    tr(
                        'The destination is open in MatrixSpy. Choose a different file.',
                        '目标文件已在 MatrixSpy 打开，请选择其他路径。'
                    )
                );
            }
        }
        const latest = getDocumentContext(filePath);
        if (
            !latest ||
            latest.dirty ||
            latest.revision !== context.revision ||
            latest.fingerprint !== context.fingerprint
        ) {
            throw new Error(
                tr(
                    'The document changed while choosing the export. Select the variable again.',
                    '文档发生变动，请重新选择导出变量。'
                )
            );
        }
        const paletteName = view?.colormap || 'grayscale';
        const custom = vscode.workspace
            .getConfiguration('matrixspy')
            .get<Record<string, number[][]>>('customColormaps', {});
        const palette = custom[paletteName] || palettes[paletteName];
        if (format === 'png' && !palette) {
            throw new Error(
                tr('Choose an available color map before exporting this image.', '请先选择可用的配色方案。')
            );
        }
        const request = {
            format,
            variable,
            path: filePath,
            dest_path: destination.fsPath,
            fingerprint: context.fingerprint,
            dest_fingerprint: destinationVersion,
            metadata_only: !!metadata,
            view,
            palette: format === 'png' ? palette : undefined
        };
        const result = await vscode.window.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: tr('MatrixSpy • Exporting ', 'MatrixSpy · 正在导出 ') + choice.label
            },
            () => bridge.exportData(request)
        );
        if (!result.success) {
            if (result.code === 'DEPENDENCY_MISSING' && format === 'xlsx') {
                const action = await vscode.window.showErrorMessage(
                    tr(
                        'Excel export needs openpyxl in the MatrixSpy Python environment.',
                        'Excel 导出需要在 MatrixSpy 使用的 Python 环境安装 openpyxl。'
                    ),
                    tr('Open setup', '打开安装向导')
                );
                if (action) {
                    await vscode.commands.executeCommand('matrixspy.installDeps');
                }
                return;
            }
            throw new Error(result.error || tr('The export failed.', '导出失败。'));
        }
        vscode.window.showInformationMessage(
            tr('Exported ', '已导出 ') +
                (variable || tr('all variables', '全部变量')) +
                tr(' to ', ' 至 ') +
                destination.fsPath
        );
    } catch (error) {
        vscode.window.showErrorMessage(tr('Export failed. ', '导出失败。') + getUserMessage(error));
    }
}
