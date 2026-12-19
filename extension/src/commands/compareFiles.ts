import * as vscode from 'vscode';
import * as path from 'path';
import { getDocumentContext, getPythonBridge } from '../extension';
import { fileFingerprint, getActiveMatFilePath } from '../utils/fileContext';
import { getUserMessage } from '../utils/errorHandler';
import type { CompareResult } from '../ipc/PythonBridge';
import { compareHtml, CompareRequest } from './compareViewer';

async function choose(title: string) {
    const files = await vscode.window.showOpenDialog({
        title,
        canSelectMany: false,
        filters: { 'MAT Files': ['mat'] }
    });
    return files?.[0].fsPath;
}

export async function compareFilesCommand(uri?: vscode.Uri, other?: vscode.Uri) {
    const bridge = getPythonBridge();
    if (!bridge) {
        throw new Error('Python is not running.');
    }
    const a =
        uri?.fsPath && /\.mat$/i.test(uri.fsPath)
            ? uri.fsPath
            : (getActiveMatFilePath() ?? (await choose('MatrixSpy · Select reference A')));
    if (!a) {
        return;
    }
    const b = other?.fsPath ?? (await choose('MatrixSpy · Select B'));
    if (!b) {
        return;
    }
    if (a === b || fileFingerprint(a) === fileFingerprint(b)) {
        throw new Error('Select two different files.');
    }
    const files = [a, b];
    const names = files.map((p) => path.basename(p));
    if (files.some((f) => getDocumentContext(f)?.dirty)) {
        throw new Error('Save pending edits before comparing.');
    }

    const panel = vscode.window.createWebviewPanel(
        'matrixspy.compare',
        names.join(' ↔ '),
        vscode.ViewColumn.Active,
        { enableScripts: true, localResourceRoots: [] }
    );
    let result: CompareResult | undefined;
    let current: AbortController | undefined;
    const listener = panel.webview.onDidReceiveMessage(async (m: CompareRequest) => {
        if (!m || (m.command !== 'compare' && m.command !== 'pair')) {
            return;
        }
        current?.abort();
        current = new AbortController();
        const { signal } = current;
        const reply = (data: object) => {
            if (!signal.aborted) {
                void panel.webview.postMessage({ ...data, id: m.id });
            }
        };
        try {
            if (m.command === 'compare') {
                const { rtol, atol, equal_nan } = m;
                result = undefined;
                const summary = await bridge.compareFiles(a, b, { rtol, atol, equal_nan }, signal);
                if (!signal.aborted) {
                    result = summary;
                    reply({ command: 'summary', names, summary });
                }
            } else {
                const detail = result?.diff_details[m.variable];
                if (!detail?.shape || detail.mismatch_count === undefined || !result) {
                    throw new Error('Select a comparable numeric array.');
                }
                const fingerprints = result.fingerprints;
                if (files.some((f, i) => fileFingerprint(f) !== fingerprints[i])) {
                    throw new Error('A file changed on disk. Compare again.');
                }
                const data = await Promise.all(
                    files.map((file, i) =>
                        bridge.loadSlice(
                            file,
                            m.variable,
                            0,
                            0,
                            {
                                axes: m.axes,
                                indices: m.indices,
                                region: m.region,
                                stride: m.stride,
                                precision: 'native',
                                fingerprint: fingerprints[i]
                            },
                            signal
                        )
                    )
                );
                reply({ command: 'pair', payloads: data.map((r) => r.data) });
            }
        } catch (e) {
            reply({ command: 'error', error: getUserMessage(e) });
        }
    });
    panel.onDidDispose(() => {
        listener.dispose();
        current?.abort();
        for (const file of files) {
            if (!getDocumentContext(file)) {
                bridge.closeFile(file);
            }
        }
    });
    panel.webview.html = compareHtml(vscode.env.language.startsWith('zh'));
}
