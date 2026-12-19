import * as fs from 'fs';
import * as vscode from 'vscode';
import { MatFileData } from '../types';

/**
 * Returns the active MAT file path using the custom editor tab API.
 */
export function getActiveMatFilePath(): string | null {
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    if (tab?.input instanceof vscode.TabInputCustom) {
        if (tab.input.viewType === 'matrixspy.matFile') {
            return tab.input.uri.fsPath;
        }
    }
    return null;
}

/**
 * Returns the active MAT file path and its associated MatFileData from the
 * provided cache, or null if no MAT file is currently active.
 */
export function getActiveFileData(
    cache: Map<string, MatFileData>
): { filePath: string; data: MatFileData } | null {
    const filePath = getActiveMatFilePath();
    if (!filePath) {
        return null;
    }
    const data = cache.get(filePath);
    if (!data) {
        return null;
    }
    return { filePath, data };
}

/** Keep integer timestamps intact across the JS/Python boundary. */
export function fileFingerprint(filePath: string): string | null {
    try {
        const stat = fs.statSync(filePath, { bigint: true });
        if (process.platform === 'win32') {
            return ['win', stat.size, stat.mtimeNs, stat.birthtimeNs].join(':');
        }
        return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
    } catch (error) {
        if ((error as { code?: string }).code === 'ENOENT') {
            return null;
        }
        throw error;
    }
}

const reserved = new Set(
    'break case catch classdef continue else elseif end for function global if otherwise parfor persistent return spmd switch try while'.split(
        ' '
    )
);
export function validVariableName(value: string): boolean {
    return /^[a-zA-Z][a-zA-Z0-9_]{0,62}$/.test(value) && !reserved.has(value);
}
