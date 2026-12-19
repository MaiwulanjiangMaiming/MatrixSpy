/* eslint-env browser */
import type { MatVariable, ParserResult } from '../types';

/** Keep structured data separate from DOM labels. Paths with {n} use MATLAB
 * linear cell order; metadata keys are never treated as struct children. */
export function variableTree(select: (name: string) => void, tr: (en: string, zh: string) => string) {
    const el = (id: string) => document.getElementById(id)!;
    const search = el('sidebarSearch') as HTMLInputElement;
    const expanded = new Set<string>();
    let result: ParserResult = { success: false };
    let selected = '';
    let limit = 300;
    const obj = (v: unknown): MatVariable | undefined =>
        v !== null && typeof v === 'object' ? (v as MatVariable) : undefined;
    const own = (v: object, key: string) => Object.prototype.hasOwnProperty.call(v, key);
    function children(v: MatVariable) {
        if (v._type === 'cell' && Array.isArray(v.data)) {
            return v.data.map((item, i): [string, unknown] => ['{' + (i + 1) + '}', item]);
        }
        if (v._type && v._type !== 'struct') {
            return [];
        }
        return Object.entries(v)
            .filter(([k]) => k !== '_type')
            .sort(([a], [b]) => a.localeCompare(b));
    }
    function resolve(path: string) {
        let v = obj(result.data);
        let value: unknown = v;
        for (const key of path.split('.')) {
            if (!v) {
                return undefined;
            }
            const cell = /^\{([1-9]\d*)\}$/.exec(key);
            if (cell && v._type === 'cell' && Array.isArray(v.data)) {
                value = v.data[Number(cell[1]) - 1];
            } else if (own(v, key) && key !== '_type' && (!v._type || v._type === 'struct')) {
                value = v[key];
            } else {
                return undefined;
            }
            v = obj(value);
        }
        return value;
    }
    function describe(v: unknown, path: string) {
        const value = obj(v);
        const meta = result.metadata && own(result.metadata, path) ? result.metadata[path] : undefined;
        if (value?._type === 'struct') {
            return 'struct';
        }
        const dims = (value?.original_shape || value?.shape || meta?.original_shape || []).join('×');
        const kind =
            value?._type === 'ndarray'
                ? value.dtype
                : value?._type || meta?.dtype || (v === null ? 'null' : typeof v);
        return [dims, kind].filter(Boolean).join(' ');
    }
    function iconFor(item: unknown, value?: MatVariable) {
        if (typeof item === 'number' || typeof item === 'boolean') { return '🔢'; }
        if (typeof item === 'string') { return '📝'; }
        switch (value?._type) {
            case 'complex': return '🔀';
            case 'sparse': return '📊';
            case 'cell': return '📦';
            case 'ndarray': return ['📦', '📈', '📊', '🎲'][value.shape?.length ?? 0] || '📦';
            case 'error': return '⚠️';
            default: return value ? '📁' : '❓';
        }
    }
    function spark(v: MatVariable) {
        if (v._type !== 'ndarray' || v.shape?.length !== 1 || !Array.isArray(v.data) || v.complex) {
            return null;
        }
        const canvas = document.createElement('canvas');
        canvas.width = 76;
        canvas.height = 32;
        canvas.className = 'sidebar-tree-shape';
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            return null;
        }
        const data: number[] = [];
        let min = Infinity,
            max = -Infinity;
        for (let i = 0; i < v.data.length; i += Math.max(1, Math.ceil(v.data.length / 76))) {
            const n = Number(v.data[i]);
            if (Number.isFinite(n)) {
                data.push(n);
                min = Math.min(n, min);
                max = Math.max(n, max);
            }
        }
        if (data.length < 2) {
            return null;
        }
        ctx.beginPath();
        data.forEach((n, i) => ctx.lineTo((i * 75) / (data.length - 1), 30 - (28 * (n - min)) / (max - min || 1)));
        ctx.strokeStyle = '#51a2e9';
        ctx.lineWidth = 2;
        ctx.stroke();
        return canvas;
    }
    function render() {
        const panel = el('sidebarContent');
        const fragment = document.createDocumentFragment();
        const query = search.value.trim().toLowerCase();
        let count = 0;
        const visit = (v: MatVariable, prefix: string, depth: number) => {
            for (const [k, item] of children(v)) {
                if (count >= limit) {
                    return;
                }
                const path = prefix + k;
                const value = obj(item);
                const desc = describe(item, path);
                const expandable =
                    value &&
                    (value._type === 'struct' ||
                        (!value._type && !!Object.keys(value).length) ||
                        (value._type === 'cell' && Array.isArray(value.data) && value.data.length > 0));
                const filter = (
                    desc +
                    ' ' +
                    (value?._type || '') +
                    ' ' +
                    (value?.matlab_class || '')
                ).toLowerCase();
                const hit = query.startsWith('type:')
                    ? filter.includes(query.slice(5).trim())
                    : path.toLowerCase().includes(query);
                if (hit) {
                    count++;
                    const row = document.createElement('div');
                    row.setAttribute('role', 'treeitem');
                    row.setAttribute('aria-selected', String(path === selected));
                    row.className = 'sidebar-tree-item' + (path === selected ? ' active' : '');
                    row.dataset.path = path;
                    row.style.setProperty('--indent', Math.min(depth, 6) * 12 + 'px');
                    const fold = document.createElement('button');
                    fold.className = 'sidebar-tree-toggle';
                    if (expandable) {
                        fold.setAttribute('aria-label', tr('Expand ', '展开 ') + path);
                        row.setAttribute('aria-expanded', String(expanded.has(path)));
                        fold.textContent = '▶';
                        fold.classList.toggle('expanded', expanded.has(path));
                        fold.onclick = () => {
                            if (expanded.has(path)) {
                                expanded.delete(path);
                            } else {
                                expanded.add(path);
                            }
                            render();
                        };
                    } else {
                        fold.disabled = true;
                        fold.classList.add('empty');
                    }
                    const button = document.createElement('button');
                    button.className = 'leaf';
                    button.title = path + '  ' + desc;
                    button.onclick = () => select(path);
                    const icon = document.createElement('span'),
                        name = document.createElement('span'),
                        caption = document.createElement('span');
                    icon.className = 'sidebar-tree-icon';
                    icon.setAttribute('aria-hidden', 'true');
                    icon.textContent = iconFor(item, value);
                    name.className = 'sidebar-tree-name';
                    const label = query ? path : k;
                    const pos = query ? label.toLowerCase().indexOf(query) : -1;
                    if (pos >= 0) {
                        const mark = document.createElement('mark');
                        mark.textContent = label.slice(pos, pos + query.length);
                        name.append(label.slice(0, pos), mark, label.slice(pos + query.length));
                    } else {
                        name.textContent = label;
                    }
                    caption.className = 'sidebar-tree-type';
                    caption.textContent = value?._type === 'ndarray'
                        ? (value.original_shape || value.shape || []).join('×') || desc
                        : value ? desc : typeof item;
                    button.setAttribute('aria-label', path + '  ' + desc);
                    button.append(icon, name);
                    const chart = value && count < 120 ? spark(value) : null;
                    if (chart) {
                        button.append(chart);
                    }
                    button.append(caption);
                    row.append(fold, button);
                    fragment.append(row);
                }
                if (expandable && (expanded.has(path) || query)) {
                    visit(value, path + '.', depth + 1);
                }
            }
        };
        if (result.data) {
            visit(result.data, '', 0);
        }
        if (!count) {
            fragment.append(tr('No matching variables', '没有匹配的变量'));
        }
        if (count === limit) {
            const next = document.createElement('button');
            next.textContent = tr('Show more', '显示更多');
            next.className = 'load-more-btn';
            next.onclick = () => {
                limit += 300;
                render();
            };
            fragment.append(next);
        }
        panel.replaceChildren(fragment);
    }
    let debounce: ReturnType<typeof setTimeout>;
    search.oninput = () => {
        clearTimeout(debounce);
        debounce = setTimeout(() => {
            limit = 300;
            render();
        }, 120);
    };
    function show(path: string) {
        selected = path;
        const parts = path.split('.');
        const crumbs = el('breadcrumb');
        crumbs.replaceChildren();
        for (let i = 1; i < parts.length; i++) {
            const parent = parts.slice(0, i).join('.');
            expanded.add(parent);
            const button = document.createElement('button');
            button.textContent = parts[i - 1];
            button.onclick = () => select(parent);
            crumbs.append(button, ' › ');
        }
        el('name').textContent = parts[parts.length - 1];
        const value = resolve(path);
        el('type').textContent = describe(value, path);
        render();
        el('sidebarContent').querySelector('.active')?.scrollIntoView?.({ block: 'nearest' });
    }
    function load(file: ParserResult) {
        result = file;
        selected = '';
        limit = 300;
        el('count').textContent = String(Object.keys(result.data || {}).length);
        render();
    }
    return { load, resolve, show, children, describe, obj };
}
