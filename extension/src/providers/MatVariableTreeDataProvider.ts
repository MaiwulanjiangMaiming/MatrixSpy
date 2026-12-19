import * as vscode from 'vscode';
import type { MatVariable } from '../types';
import type { MatEditableDocument } from './MatEditableDocument';

interface ItemContext {
    path: string;
    filePath: string;
    revision: number;
    value: unknown;
    info?: MatVariable;
}

function fields(value: unknown): [string, unknown][] {
    if (!value || typeof value !== 'object') {
        return [];
    }
    const v = value as MatVariable;
    if (v._type === 'cell' && Array.isArray(v.data)) {
        return v.data.map((el, i) => ['{' + (i + 1) + '}', el]);
    }
    if (v._type && v._type !== 'struct') {
        return [];
    }
    return Object.keys(v)
        .filter((key) => key !== '_type')
        .sort()
        .map((key) => [key, v[key]]);
}

export function summary(context: ItemContext) {
    const { value, info, path } = context;
    const v = value && typeof value === 'object' ? (value as MatVariable) : undefined;
    const shape = v?.original_shape ?? info?.original_shape ?? v?.shape;
    const type = v?._type ?? info?.matlab_class ?? (value === null ? 'null' : v ? 'struct' : typeof value);
    const description = [
        shape?.join('×'),
        v?.dtype ?? info?.dtype,
        type,
        v?.complex ? 'complex' : '',
        v?.nnz !== undefined ? 'nnz=' + v.nnz : ''
    ]
        .filter(Boolean)
        .join(' ');
    const lines = [path, description];
    if (!v) {
        lines.push(String(value));
    }
    if (type === 'complex') {
        lines.push(String(v?.real) + ' + (' + String(v?.imag) + ')i');
    }
    if (type === 'struct') {
        lines.push(
            fields(value)
                .map(([key]) => key)
                .join(', ')
        );
    }
    for (const [name, stat] of Object.entries(v?.statistics ?? {})) {
        if (stat !== null && typeof stat !== 'object') {
            lines.push(name + ' = ' + stat);
        }
    }
    return { description, text: lines.join('\n') };
}

export class MatTreeItem extends vscode.TreeItem {
    constructor(
        label: string,
        readonly metadata: ItemContext,
        root: boolean
    ) {
        const children = fields(metadata.value);
        super(
            label,
            children.length ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None
        );
        const { path, filePath, revision } = metadata;
        this.command = {
            command: 'matrixspy.showVariable',
            title: 'Show Variable',
            arguments: [path, filePath, revision]
        };
        this.contextValue = root ? 'matVariable' : 'matField';
        const { description, text } = summary(metadata);
        this.description = description;
        this.tooltip = text.slice(0, 4096);
        const value = metadata.value as MatVariable | null;
        const icon = children.length
            ? 'folder'
            : value?._type === 'sparse'
              ? 'diff'
              : value?.shape?.length === 1
                ? 'graph-line'
                : value?.shape
                  ? 'table'
                  : typeof value === 'string'
                    ? 'symbol-string'
                    : 'symbol-numeric';
        this.iconPath = new vscode.ThemeIcon(icon);
    }
}

export class MatVariableTreeDataProvider implements vscode.TreeDataProvider<MatTreeItem> {
    private readonly changed = new vscode.EventEmitter<MatTreeItem | undefined>();
    readonly onDidChangeTreeData = this.changed.event;
    private document?: MatEditableDocument;
    private revision?: number;

    setDocument(doc?: MatEditableDocument) {
        if (this.document === doc && this.revision === doc?.revision) {
            return;
        }
        this.document = doc;
        this.revision = doc?.revision;
        this.changed.fire(undefined);
    }

    getTreeItem(item: MatTreeItem) {
        return item;
    }

    getChildren(item?: MatTreeItem): MatTreeItem[] {
        const doc = this.document;
        if (
            !doc?.data ||
            (item && (item.metadata.revision !== doc.revision || item.metadata.filePath !== doc.filePath))
        ) {
            return [];
        }
        const entries = fields(item ? item.metadata.value : doc.data);
        return entries.map(([label, value]) => {
            const path = item ? item.metadata.path + '.' + label : label;
            return new MatTreeItem(
                label,
                { path, value, info: doc.metadata?.[path], filePath: doc.filePath, revision: doc.revision },
                !item
            );
        });
    }

    dispose() {
        this.changed.dispose();
    }
}
