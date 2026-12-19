// Exercise the command boundary. tests/unit/python/test_matrix_write.py reads
// back the actual files, including values that cannot be represented in JS.
jest.mock(
    'vscode',
    () => ({
        window: {
            showQuickPick: jest.fn(),
            showSaveDialog: jest.fn(),
            showInputBox: jest.fn(),
            showErrorMessage: jest.fn(),
            showInformationMessage: jest.fn(),
            withProgress: jest.fn((_options, run) => run())
        },
        commands: { executeCommand: jest.fn() },
        workspace: { getConfiguration: () => ({ get: () => ({}) }) },
        Uri: { file: (p: string) => ({ fsPath: p }) },
        ProgressLocation: { Notification: 15 }
    }),
    { virtual: true }
);
jest.mock('../extension', () => ({
    getFileDataCache: jest.fn(),
    getPythonBridge: jest.fn(),
    getDocumentContext: jest.fn()
}));
jest.mock('../utils/fileContext', () => ({
    fileFingerprint: jest.fn(),
    getActiveFileData: jest.fn()
}));

import * as vscode from 'vscode';
import { getDocumentContext, getFileDataCache, getPythonBridge } from '../extension';
import { getActiveFileData, fileFingerprint } from '../utils/fileContext';
import { exportCommand } from '../commands/exportData';
import { generateMatlabCode, generatePythonCode } from '../commands/generateCode';
import type { ViewState } from '../types';

const send = jest.fn();
const pick = vscode.window.showQuickPick as jest.Mock;
const context = getDocumentContext as jest.Mock;
const active = getActiveFileData as jest.Mock;
const loaded = { revision: 4, dirty: false, fingerprint: 'source' };
const volume = { _type: 'ndarray', shape: [2, 3, 5], dtype: 'complex64', complex: true, data: null };
const view: ViewState = {
    variableName: 'D.echo',
    axes: [2, 0],
    indices: [0, 2, 0],
    region: [1, 0, 3, 2],
    transform: 'fft',
    mode: 'phase',
    logMode: true,
    window: [-1, 1],
    colormap: 'viridis'
};

beforeEach(() => {
    jest.clearAllMocks();
    send.mockResolvedValue({ success: true });
    (getFileDataCache as jest.Mock).mockReturnValue(new Map([['/source.mat', {}]]));
    (getPythonBridge as jest.Mock).mockReturnValue({ exportData: send });
    context.mockReturnValue(loaded);
    active.mockReturnValue({
        filePath: '/source.mat',
        data: { x: { _type: 'ndarray', shape: [256, 256], data: null } }
    });
    (fileFingerprint as jest.Mock).mockImplementation((file) =>
        file === '/source.mat' ? 'source' : 'destination'
    );
    pick.mockImplementation((items) => items[0]);
    (vscode.window.showInputBox as jest.Mock).mockResolvedValue('');
    (vscode.window.showSaveDialog as jest.Mock).mockResolvedValue({ fsPath: '/output' });
});

it.each(['npy', 'csv', 'xlsx', 'png', 'hdf5', 'json'] as const)('uses original data for %s', async (format) => {
    await exportCommand(format);
    expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
            format,
            path: '/source.mat',
            variable: format === 'json' ? '' : 'x',
            dest_path: '/output',
            fingerprint: 'source',
            dest_fingerprint: 'destination'
        })
    );
    expect(send.mock.calls[0][0]).not.toHaveProperty('data');
    expect(vscode.window.showInformationMessage).toHaveBeenCalledTimes(1);
});

it('separates JSON metadata from a complete export', async () => {
    pick.mockImplementationOnce((items) => items.find((item: { metadata?: boolean }) => item.metadata));
    await exportCommand();
    expect(send).toHaveBeenCalledWith(
        expect.objectContaining({ format: 'json', variable: '', metadata_only: true })
    );
});

it('uses selected axes, region, exact indices, transform, palette and complex mode for the current picture', async () => {
    context.mockReturnValue({ ...loaded, view });
    await exportCommand('png');
    expect(send).toHaveBeenCalledWith(
        expect.objectContaining({ variable: 'D.echo', view, palette: expect.arrayContaining([[0, 68, 1, 84]]) })
    );
});

it('asks for a concrete plane before writing a volume to a table', async () => {
    active.mockReturnValue({ filePath: '/source.mat', data: { echo: volume } });
    (vscode.window.showInputBox as jest.Mock).mockResolvedValueOnce('4');
    await exportCommand('csv');
    expect(send).toHaveBeenCalledWith(
        expect.objectContaining({ view: { variableName: 'echo', axes: [0, 1], indices: [0, 0, 3] } })
    );
});

it('prevents dirty-document exports', async () => {
    context.mockReturnValue({ ...loaded, dirty: true });
    await exportCommand('csv');
    expect(send).not.toHaveBeenCalled();
    expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('Save pending changes'));
});

it('checks the document revision again after the save dialog', async () => {
    context.mockReturnValueOnce(loaded).mockReturnValue({ ...loaded, revision: 5 });
    await exportCommand('npy');
    expect(send).not.toHaveBeenCalled();
    expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
});

it('does not send an export after cancelling the save dialog', async () => {
    (vscode.window.showSaveDialog as jest.Mock).mockResolvedValueOnce(undefined);
    await exportCommand('csv');
    expect(send).not.toHaveBeenCalled();
});

it('reports a plain bridge error and never announces success', async () => {
    send.mockRejectedValueOnce({ message: 'Connection closed' });
    await exportCommand('npy');
    expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('Connection closed'));
    expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
});

it('reports a backend error and never announces success', async () => {
    send.mockResolvedValueOnce({ success: false, code: 'FILE_CHANGED', error: 'Disk changed' });
    await exportCommand('csv');
    expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('Disk changed'));
    expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
});

it('offers environment setup on missing Excel dependencies', async () => {
    send.mockResolvedValueOnce({ success: false, code: 'DEPENDENCY_MISSING' });
    (vscode.window.showErrorMessage as jest.Mock).mockResolvedValueOnce('Open setup');
    await exportCommand('xlsx');
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith('matrixspy.installDeps');
});

it('generates MATLAB with 1-based coordinates and quoted field access', () => {
    const script = generateMatlabCode("/me/hao's.mat", 'D.cells.{2}', view);
    expect(script).toContain("file = '/me/hao''s.mat';");
    expect(script).toContain("data = data.('cells');");
    expect(script).toContain('data = data{2};');
    expect(script).toContain('displayAxes = [3 1];');
    expect(script).toContain('fixedIndices = [1 3 1];');
    expect(script).toContain('region = [2 1 3 2];');
    expect(script).toContain("mode = 'phase';");
});

it('generates Python with exact indices, all remaining axes fixed and safe literals', () => {
    const script = generatePythonCode('/path/"test".mat', 'D.echo', view);
    expect(script).toContain(JSON.stringify('/path/"test".mat'));
    expect(script).toContain('"indices":[0,2,0]');
    expect(script).toContain('"axes":[2,0]');
    expect(script).toContain('"transform":"fft"');
    expect(script).toContain('for dim in range(array.ndim)');
    expect(script).toContain('if sparse.issparse(data)');
    expect(script).toContain('elif not data.size');
});

it('blocks non-MAT export over a MAT file', async () => {
    (vscode.window.showSaveDialog as jest.Mock).mockResolvedValueOnce({ fsPath: '/archived.MaT' });
    await exportCommand('npy');
    expect(send).not.toHaveBeenCalled();
    expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(
        expect.stringContaining('cannot replace a MAT file')
    );
});

it('blocks an alias of a different open document', async () => {
    (getFileDataCache as jest.Mock).mockReturnValue(
        new Map([
            ['/source.mat', {}],
            ['/another.mat', {}]
        ])
    );
    // /output and /another.mat have distinct paths but the same fingerprint.
    await exportCommand('csv');
    expect(send).not.toHaveBeenCalled();
    expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('open in MatrixSpy'));
});
