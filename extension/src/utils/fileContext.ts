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
    // Fallback: check active text editor languageId
    const editor = vscode.window.activeTextEditor;
    if (editor && editor.document.languageId === 'mat') {
        return editor.document.uri.fsPath;
    }
    return null;
}

/**
 * Returns the active MAT file path and its associated MatFileData from the
 * provided cache, or null if no MAT file is currently active.
 */
export function getActiveFileData(cache: Map<string, MatFileData>): { filePath: string; data: MatFileData } | null {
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
