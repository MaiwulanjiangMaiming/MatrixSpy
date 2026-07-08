import * as vscode from 'vscode';
import { PythonBridge } from '../ipc/PythonBridge';
import { MatFileData } from '../types';

let currentWebviewPanel: vscode.WebviewPanel | null = null;

/** Format a number for compact tooltip display. */
function formatNum(n: number | string): string {
    if (typeof n === 'string') {return n;}
    if (!isFinite(n)) {return String(n);}
    if (n === 0) {return '0';}
    const abs = Math.abs(n);
    if (abs >= 1e6 || abs < 1e-4) {return n.toExponential(3);}
    if (Number.isInteger(n)) {return String(n);}
    return n.toFixed(4);
}

export function setCurrentWebviewPanel(panel: vscode.WebviewPanel | null): void {
    currentWebviewPanel = panel;
}

export function showVariable(name: string, value: any): void {
    if (currentWebviewPanel) {
        currentWebviewPanel.webview.postMessage({
            command: 'showVariable',
            variableName: name,
            variableValue: value
        });
    }
}

export class MatVariableTreeDataProvider implements vscode.TreeDataProvider<MatTreeItem> {
    private _onDidChangeTreeData = new vscode.EventEmitter<MatTreeItem | undefined | null>();
    readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

    /** Single source of truth for the tree. Previously a module-level
     *  `currentData` shadowed this field, causing state inconsistencies. */
    private data: MatFileData | null = null;

    constructor(private readonly pythonBridge: PythonBridge) {}

    setData(data: MatFileData): void {
        this.data = data;
        this._onDidChangeTreeData.fire(undefined);
    }

    clear(): void {
        this.data = null;
        this._onDidChangeTreeData.fire(undefined);
    }

    getTreeItem(element: MatTreeItem): vscode.TreeItem {
        return element;
    }

    getChildren(element?: MatTreeItem): MatTreeItem[] {
        if (!this.data) {
            return [];
        }

        const sourceData = this.data;

        if (!element) {
            return Object.keys(sourceData)
                .sort()
                .map(key => this.createTreeItem(key, sourceData[key]));
        }

        const value = element.metadata?.value;
        if (value && typeof value === 'object' && value._type === 'cell') {
            // MATLAB cell array: children are the indexed elements {1}, {2}, ...
            const elements = Array.isArray(value.data) ? value.data : [];
            return elements.map((el: any, idx: number) =>
                this.createTreeItem(`{${idx + 1}}`, el, element.label as string));
        }
        if (value && typeof value === 'object' && value._type !== 'ndarray' && value._type !== 'complex') {
            const keys = Object.keys(value).filter(k => k !== '_type');
            return keys.map(key => this.createTreeItem(key, value[key], element.label as string));
        }

        return [];
    }

    private createTreeItem(name: string, value: any, parentPath?: string): MatTreeItem {
        const type = this.formatType(value);
        const icon = this.getIcon(value);
        const path = parentPath ? `${parentPath}.${name}` : name;

        const isStruct = value && typeof value === 'object' &&
            value._type !== 'ndarray' && value._type !== 'complex' && value._type !== 'cell';
        const isCell = value && value._type === 'cell' && Array.isArray(value.data) && value.data.length > 0;
        const hasChildren = (isStruct && Object.keys(value).some(k => k !== '_type')) || isCell;

        const item = new MatTreeItem(
            name,
            hasChildren ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None,
            {
                command: 'matrixspy.showVariable',
                title: 'Show Variable',
                arguments: [path, value]
            }
        );

        item.description = type;
        item.iconPath = icon;
        item.tooltip = this.getTooltip(name, value);
        item.metadata = { value, path };

        return item;
    }

    private formatType(value: any): string {
        if (typeof value === 'number') {return 'number';}
        if (typeof value === 'string') {return 'string';}
        if (value && value._type === 'complex') {return 'complex';}
        if (value && value._type === 'sparse') {
            const shape = value.shape;
            const nnz = value.nnz;
            if (Array.isArray(shape) && shape.length === 2) {return `${shape[0]}×${shape[1]} sparse (${nnz} nz)`;}
            return `sparse (${nnz} nz)`;
        }
        if (value && value._type === 'cell') {
            const shape = value.shape;
            if (Array.isArray(shape) && shape.length === 1) {return `${shape[0]} cell`;}
            if (Array.isArray(shape)) {return shape.join('×') + ' cell';}
            return 'cell';
        }
        if (value && value._type === 'ndarray') {
            const shape = value.shape;
            if (shape.length === 1) {return `${shape[0]}`;}
            if (shape.length === 2) {return `${shape[0]}×${shape[1]}`;}
            return shape.join('×');
        }
        if (typeof value === 'object') {
            const fieldCount = Object.keys(value).filter(k => k !== '_type').length;
            return `struct (${fieldCount})`;
        }
        return typeof value;
    }

    private getIcon(value: any): vscode.ThemeIcon {
        if (typeof value === 'number') {return new vscode.ThemeIcon('symbol-numeric');}
        if (typeof value === 'string') {return new vscode.ThemeIcon('symbol-string');}
        if (value && value._type === 'complex') {return new vscode.ThemeIcon('symbol-operator');}
        if (value && value._type === 'sparse') {return new vscode.ThemeIcon('diff');}
        if (value && value._type === 'cell') {return new vscode.ThemeIcon('symbols');}
        if (value && value._type === 'ndarray') {
            if (value.shape.length === 1) {return new vscode.ThemeIcon('graph-line');}
            if (value.shape.length === 2) {return new vscode.ThemeIcon('table');}
            return new vscode.ThemeIcon('symbol-array');
        }
        if (typeof value === 'object') {return new vscode.ThemeIcon('folder');}
        return new vscode.ThemeIcon('symbol-misc');
    }

    private getTooltip(name: string, value: any): vscode.MarkdownString {
        const md = new vscode.MarkdownString();
        md.supportThemeIcons = true;
        md.isTrusted = true;

        if (value && value._type === 'sparse') {
            const shape = Array.isArray(value.shape) ? value.shape.join('×') : '?';
            const nnz = value.nnz || 0;
            const size = value.size || 0;
            const sparsity = typeof value.sparsity === 'number' ? (value.sparsity * 100).toFixed(2) : '?';
            const fmt = value.format || 'sparse';
            md.appendMarkdown(`**${name}** — \`${shape}\` sparse matrix (\`${fmt}\`)\n\n`);
            md.appendMarkdown(`- **nnz**: ${nnz.toLocaleString()}\n`);
            md.appendMarkdown(`- **density**: ${(100 - parseFloat(sparsity)).toFixed(2)}%\n`);
            md.appendMarkdown(`- **dtype**: ${value.dtype || '?'}\n`);
            const stats = value.statistics;
            if (stats && typeof stats.min === 'number') {
                md.appendMarkdown(`- **nonzero min**: ${stats.min}\n`);
                md.appendMarkdown(`- **nonzero max**: ${stats.max}\n`);
                md.appendMarkdown(`- **nonzero mean**: ${stats.mean}\n`);
            }
            if (value.data === null) {
                md.appendMarkdown(`\n*Data not inlined (too large). Use scipy/MATLAB to access.*`);
            }
            return md;
        }
        if (value && value._type === 'cell') {
            const shape = Array.isArray(value.shape) ? value.shape.join('×') : '?';
            const size = typeof value.size === 'number' ? value.size : (Array.isArray(value.data) ? value.data.length : 0);
            md.appendMarkdown(`**${name}** — \`${shape}\` cell array (${size} element${size === 1 ? '' : 's'})`);
            // Summarize element types so users can see what's inside without expanding.
            const elements = Array.isArray(value.data) ? value.data : [];
            if (elements.length > 0) {
                const typeCounts: Record<string, number> = {};
                for (const el of elements) {
                    let t: string;
                    if (el && typeof el === 'object') {
                        t = el._type || 'struct';
                    } else {
                        t = typeof el;
                    }
                    typeCounts[t] = (typeCounts[t] || 0) + 1;
                }
                const summary = Object.entries(typeCounts)
                    .map(([t, n]) => `${n}× ${t}`)
                    .join(', ');
                md.appendMarkdown(`\n\n\`${summary}\``);
            }
            return md;
        }
        if (value && value._type === 'ndarray') {
            const shape = value.shape.join('×');
            const dtype = value.dtype || 'unknown';
            md.appendMarkdown(`**${name}** — \`${shape}\` ${dtype} array`);
            const stats = value.statistics || value.stats;
            if (stats) {
                const lines: string[] = [];
                if (stats.min !== null && stats.min !== undefined) {
                    lines.push(`min: \`${formatNum(stats.min)}\``);
                }
                if (stats.max !== null && stats.max !== undefined) {
                    lines.push(`max: \`${formatNum(stats.max)}\``);
                }
                if (stats.mean !== null && stats.mean !== undefined) {
                    lines.push(`mean: \`${formatNum(stats.mean)}\``);
                }
                if (stats.std !== null && stats.std !== undefined) {
                    lines.push(`std: \`${formatNum(stats.std)}\``);
                }
                if (lines.length > 0) {
                    md.appendMarkdown('\n\n' + lines.join('  |  '));
                }
                const extras: string[] = [];
                if (typeof stats.sparsity === 'number') {
                    extras.push(`sparsity: \`${(stats.sparsity * 100).toFixed(1)}%\``);
                }
                if (typeof stats.nan_count === 'number' && stats.nan_count > 0) {
                    extras.push(`NaN: \`${stats.nan_count}\``);
                }
                if (extras.length > 0) {
                    md.appendMarkdown('\n\n' + extras.join('  |  '));
                }
            }
            return md;
        }
        if (value && value._type === 'complex') {
            const r = value.real;
            const i = value.imag;
            md.appendMarkdown(`**${name}** — complex \`${r}${i >= 0 ? '+' : ''}${i}i\``);
            return md;
        }
        if (typeof value === 'object' && value._type !== 'complex') {
            const fields = Object.keys(value).filter(k => k !== '_type');
            md.appendMarkdown(`**${name}** — struct (${fields.length} fields)`);
            if (fields.length > 0) {
                md.appendMarkdown('\n\n`' + fields.join('`, `') + '`');
            }
            return md;
        }
        md.appendMarkdown(`**${name}** — \`${this.formatType(value)}\``);
        if (typeof value === 'number' || typeof value === 'string') {
            md.appendMarkdown(`\n\n\`${String(value)}\``);
        }
        return md;
    }
}

export class MatTreeItem extends vscode.TreeItem {
    metadata?: { value: any; path: string };

    constructor(
        label: string,
        collapsibleState: vscode.TreeItemCollapsibleState,
        command?: vscode.Command
    ) {
        super(label, collapsibleState);
        if (command) {
            this.command = command;
        }
    }
}
