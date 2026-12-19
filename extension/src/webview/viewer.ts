/// <reference lib="dom" />
/* eslint-env browser */
import type { MatVariable, ParserResult, ViewState } from '../types';
import type { ExtensionToWebview, WebviewToExtension } from '../types/messages';
import type {
    Axes,
    Cell,
    Mode,
    Plane,
    Range,
    Region,
    Spec,
    Statistics,
    Transform,
    paint,
    planeTools
} from './plane';
import type { classicView } from './classic';
import type { graphics } from './graphics';
import type { variableTree } from './tree';
import type { planeTransport } from './transport';

interface Preferences {
    theme?: string;
    path?: string;
    view?: ViewState;
    table?: boolean;
    vectorChart?: boolean;
    collapsed?: boolean;
    locked?: boolean;
    animate?: number;
}

declare function acquireVsCodeApi(): {
    getState(): Preferences | undefined;
    setState(value: Preferences): void;
    postMessage(value: WebviewToExtension): void;
};

/** The document and current frame are independent. Every frame invalidation
 * hides numbers, overlays and copy actions immediately, before any async work. */
export function startViewer(
    makeTools: typeof planeTools,
    rasterize: typeof paint,
    makeGraphics: typeof graphics,
    makeTree: typeof variableTree,
    transport: typeof planeTransport,
    makeClassic: typeof classicView,
    palettes: Record<string, number[][]>,
    version: string
) {
    const vscode = acquireVsCodeApi();
    const send = (message: WebviewToExtension) => vscode.postMessage(message);
    const zh = /^zh\b/i.test(navigator.language);
    const tr = (en: string, cn: string) => (zh ? cn : en);
    document.documentElement.lang = zh ? 'zh' : 'en';
    if (zh) {
        for (const node of Array.from(document.querySelectorAll<HTMLElement>('[data-zh]'))) {
            node.textContent = node.dataset.zh ?? '';
        }
    }
    const el = (id: string) => document.getElementById(id)!;
    const input = (id: string) => el(id) as HTMLInputElement;
    const dialog = (id: string) => el(id) as HTMLDialogElement;
    const txt = (id: string, text: string) => {
        el(id).textContent = text;
    };
    const pressed = (id: string, on: boolean) => el(id).setAttribute('aria-pressed', String(on));
    const on = (id: string, action: () => void) => {
        el(id).onclick = action;
    };
    const button = (title: string, action: () => void) => {
        const b = document.createElement('button');
        b.textContent = title;
        b.onclick = action;
        return b;
    };
    const option = (id: string, text: string, value: string) => el(id).append(new Option(text, value));
    const clamp = (n: number, length: number) =>
        Math.min(length - 1, Math.max(0, Number.isSafeInteger(n) ? n : 0));
    const savedState = vscode.getState();
    // Older versions also wrote JSON strings. Do not retain obsolete payloads.
    const prefs: Preferences = savedState && typeof savedState === 'object' ? savedState : {};
    const classic = makeClassic();
    const tools = makeTools(),
        tree = makeTree(select, tr);
    const graph = makeGraphics(tools, rasterize, inspect, measure, menu);
    const scheduler = transport(tools, send, loaded, failed);
    let file: ParserResult = { success: false },
        revision = -1,
        selected = '';
    let value: MatVariable = {},
        shape: number[] = [];
    let axes: Axes = [0, 1],
        indices: number[] = [],
        region: Region | undefined,
        animate = 2;
    let transform: Transform = 'none',
        mode: Mode = 'real',
        log = false;
    let colors = new Map(Object.entries(palettes)),
        palette = 'grayscale';
    let table = !!prefs.table,
        locked = false,
        windowRange: Range = [0, 1],
        span: Range = [0, 1];
    let plane: Plane | undefined,
        spec: Spec | undefined,
        samples = new Float64Array(0);
    let stats: Statistics,
        preciseWarning = false,
        pinned: Cell | undefined,
        cursor: Cell | undefined;
    let playing = false,
        advance: ReturnType<typeof setTimeout>,
        debounce: ReturnType<typeof setTimeout>;
    let statsRequest = Math.floor(Math.random() * 1e12),
        scanTimer: ReturnType<typeof setTimeout>;
    let rowOffset = 0,
        colOffset = 0,
        filtered: Cell[] = [];
    const narrow = () => window.innerWidth <= 640;
    const isVector = () => shape.length === 2 && shape.includes(1);
    const complex = () => !!value.complex || /^complex/.test(value.dtype || '') || transform !== 'none';
    const view = (): ViewState => ({
        variableName: selected,
        axes,
        indices,
        region,
        mode,
        transform,
        window: plane || locked ? windowRange : undefined,
        colormap: palette,
        logMode: log
    });
    function sync() {
        if (!selected) {
            return;
        }
        const selection = shape.length >= 2 ? view() : { variableName: selected };
        send({
            command: 'variableSelected',
            revision,
            variableName: selected,
            view: selection,
            varInfo: { shape: shape.length ? shape : undefined, dtype: value.dtype, memory_mb: value.memory_mb }
        });
        Object.assign(prefs, { path: file.file_path, view: selection, table, locked, animate });
        vscode.setState(prefs);
    }

    function setSidebar(open: boolean) {
        el('sidebar').hidden = !open;
        el('headerToggle').setAttribute('aria-expanded', String(open));
        if (!narrow()) {
            prefs.collapsed = !open;
            vscode.setState(prefs);
        }
    }
    setSidebar(!prefs.collapsed && !narrow());
    on('headerToggle', () => setSidebar(el('sidebar').hidden));
    on('sidebarToggle', () => {
        setSidebar(false);
        el('headerToggle').focus();
    });
    el('mainContent').addEventListener('pointerdown', () => {
        if (narrow()) {
            setSidebar(false);
        }
    });
    let wasNarrow = narrow();
    window.addEventListener('resize', () => {
        if (wasNarrow !== narrow()) {
            wasNarrow = narrow();
            setSidebar(!wasNarrow && !prefs.collapsed);
        }
    });

    function showDetails(raw: unknown) {
        const details = el('details');
        details.replaceChildren();
        const obj = tree.obj(raw);
        if (!obj) {
            const scalar = document.createElement('div');
            scalar.className = typeof raw === 'number' ? 'scalar-value' : 'string-value';
            scalar.textContent = typeof raw === 'string' && !value.dtype ? JSON.stringify(raw) : String(raw);
            details.append(scalar);
        } else if (obj._type === 'complex') {
            const group = document.createElement('div');
            group.className = 'complex-view';
            for (const [label, n] of [['Real', String(obj.real)], ['Imaginary', String(obj.imag) + 'i']]) {
                const part = document.createElement('div'), name = document.createElement('div'),
                    content = document.createElement('div');
                part.className = 'complex-part';
                name.className = 'complex-label';
                content.className = 'complex-value';
                name.textContent = label;
                content.textContent = n;
                part.append(name, content);
                group.append(part);
            }
            details.append(group);
        } else if (obj._type === 'sparse') {
            details.textContent =
                tr('Nonzero entries ', '非零元素 ') +
                obj.nnz +
                tr(' · Sparsity ', ' · 稀疏度 ') +
                ((obj.sparsity || 0) * 100).toFixed(4) +
                '% · ' +
                obj.format;
            const data = obj.data as { row: number[]; col: number[]; val: unknown[] } | undefined;
            if (data) {
                const list = document.createElement('pre');
                list.textContent = data.val
                    .slice(0, 100)
                    .map((v, i) => '(' + (data.row[i] + 1) + ',' + (data.col[i] + 1) + ')   ' + JSON.stringify(v))
                    .join('\n');
                if (data.val.length > 100) {
                    list.append('\n…');
                }
                details.append(list);
            }
        } else if (obj._type === 'error' || (obj.error && obj._type !== 'struct')) {
            details.textContent = String(obj.error);
        } else if (obj._type === 'ndarray') {
            if ((obj.shape || []).includes(0)) {
                details.textContent = tr('Empty array', '空数组');
            } else if (/^(?:str|bytes|[<>|]?[US])/.test(obj.dtype || '')) {
                details.textContent = JSON.stringify(obj.data, null, 2);
            }
        } else {
            const children = tree.children(obj);
            details.append(tr('Fields and elements ', '字段与元素 ') + children.length + '\n');
            for (const [key, child] of children.slice(0, 100)) {
                const path = selected + '.' + key;
                const field = button('', () => select(path));
                const name = document.createElement('span'), meta = document.createElement('span');
                field.className = 'struct-field';
                name.className = 'struct-field-name';
                name.textContent = key;
                meta.className = 'struct-field-meta';
                meta.textContent = tree.describe(child, path);
                field.append(name, meta);
                if (typeof child === 'number' || typeof child === 'string' || typeof child === 'boolean') {
                    const preview = document.createElement('span');
                    preview.className = 'struct-field-value';
                    preview.textContent = String(child).slice(0, 100);
                    field.append(preview);
                }
                details.append(field);
            }
            if (children.length > 100) {
                details.append(tr('More in Variables…', '更多条目见变量栏…'));
            }
        }
    }

    function select(path: string, restore?: Preferences) {
        const raw = tree.resolve(path);
        if (raw === undefined) {
            return;
        }
        stop();
        resetFrame(true);
        clearTimeout(scanTimer);
        statsRequest++;
        selected = path;
        const item = tree.obj(raw);
        const metadata =
            file.metadata && Object.prototype.hasOwnProperty.call(file.metadata, path) ? file.metadata[path] : {};
        value = item?._type === 'struct' ? { _type: 'struct' } : { ...metadata, ...item };
        tree.show(path);
        if (narrow()) {
            setSidebar(false);
        }
        el('welcome').hidden = true;
        el('notice').hidden = true;
        el('preview').hidden = false;
        el('mainContent').scrollTop = 0;
        el('preview').querySelector('.preview-content')!.scrollTop = 0;
        el('search').hidden = true;
        input('vsInput').value = '';
        el('whole').hidden = true;
        txt('wholeStats', '');
        const attributes = { ...value };
        delete attributes.data;
        txt('metadata', JSON.stringify(attributes, null, 2));
        el('source').hidden = Object.keys(attributes).length === 0;
        classic.metadata(value, raw, value.original_shape || value.shape || []);
        showDetails(raw);
        shape = [];
        const saved = restore?.view;
        const isNumberArray =
            item?._type === 'ndarray' &&
            !item.error &&
            !!item.shape &&
            !item.shape.includes(0) &&
            !/^(?:str|bytes|[<>|]?[US])/.test(item.dtype || '');
        el('numeric').hidden = !isNumberArray;
        input('exportBtn').disabled = false;
        if (!isNumberArray) {
            sync();
            return;
        }
        shape = (value.original_shape || value.shape || []).slice();
        while (shape.length < 2) {
            shape.unshift(1);
        }
        const preferred = shape.flatMap((n, i) => (n > 1 ? [i] : []));
        axes = shape.length > 2 && preferred.length >= 2 ? [preferred[0], preferred[1]] : [0, 1];
        if (
            saved?.axes &&
            saved.axes.length === 2 &&
            new Set(saved.axes).size === 2 &&
            saved.axes.every((a) => Number.isInteger(a) && a >= 0 && a < shape.length)
        ) {
            axes = [saved.axes[0], saved.axes[1]];
        }
        indices = shape.map((n, i) => (axes.includes(i) ? 0 : clamp(saved?.indices?.[i] ?? 0, n)));
        transform = saved?.transform || 'none';
        mode = complex() ? saved?.mode || 'magnitude' : 'real';
        log = !!saved?.logMode;
        locked = !!restore?.locked && !!saved?.window;
        if (saved?.window) {
            windowRange = [saved.window[0], saved.window[1]];
        }
        animate = restore?.animate ?? shape.length - 1;
        region = undefined;
        if (saved?.region?.length === 4) {
            const [top, left, h, w] = saved.region;
            if (
                top >= 0 &&
                left >= 0 &&
                h > 0 &&
                w > 0 &&
                top + h <= shape[axes[0]] &&
                left + w <= shape[axes[1]]
            ) {
                region = [top, left, h, w];
            }
        }
        el('whole').hidden = false;
        input('wholeBtn').disabled = false;
        input('transform').value = transform;
        reflectMode();
        pressed('log', log);
        setAxesVisible(!isVector() && (shape.length > 2 || axes[0] !== 0));
        dimensions();
        request();
    }

    function setAxesVisible(open: boolean) {
        el('dimensions').hidden = !open;
        el('axesBtn').setAttribute('aria-expanded', String(open));
    }
    on('axesBtn', () => setAxesVisible(el('dimensions').hidden));
    on('more', () => {
        const open = el('advanced').hidden;
        el('advanced').hidden = !open;
        el('more').setAttribute('aria-expanded', String(open));
        txt('more', (open ? '▾ ' : '▸ ') + tr('Analysis', '分析工具'));
    });
    txt('more', '▸ ' + tr('Analysis', '分析工具'));
    function dimensions() {
        const axisLabel = (d: number) => 'D' + (d + 1) + ' · ' + shape[d];
        el('axesBtn').hidden = isVector() || shape.length !== 2;
        pressed('axesBtn', axes[0] !== 0);
        for (const [i, id] of ['rowAxis', 'colAxis'].entries()) {
            el(id).replaceChildren();
            shape.forEach((_, d) => option(id, axisLabel(d), String(d)));
            input(id).value = String(axes[i]);
        }
        const slices = el('slices');
        slices.replaceChildren();
        el('playAxis').replaceChildren();
        const fixed = shape.map((_, d) => d).filter((d) => !axes.includes(d) && shape[d] > 1);
        if (!fixed.includes(animate)) {
            animate = fixed[fixed.length - 1] ?? 0;
        }
        el('cine').hidden = fixed.length === 0;
        for (const d of fixed) {
            option('playAxis', axisLabel(d), String(d));
            const line = document.createElement('div'),
                label = document.createElement('strong');
            label.textContent = 'D' + (d + 1);
            line.className = 'slice';
            const slider = document.createElement('input'),
                index = document.createElement('input');
            slider.type = 'range';
            slider.id = 'sliceSlider' + d;
            index.type = 'number';
            index.className = 'index';
            index.id = 'sliceValue' + d;
            for (const control of [slider, index]) {
                control.min = '1';
                control.max = String(shape[d]);
                control.value = String(indices[d] + 1);
                control.setAttribute('aria-label', 'D' + (d + 1) + tr(' index', ' 索引'));
            }
            slider.oninput = () => {
                stop();
                step(d, Number(slider.value) - 1, true);
            };
            index.onchange = () => {
                stop();
                step(d, Number(index.value) - 1);
            };
            line.append(label, slider, index, '/ ' + shape[d]);
            slices.append(line);
        }
        input('playAxis').value = String(animate);
        const fftLimit = shape[axes[0]] * shape[axes[1]] > 4194304;
        if (fftLimit) {
            transform = 'none';
            input('transform').value = 'none';
        }
        input('transform').disabled = fftLimit;
        input('transform').title = fftLimit
            ? tr('FFT limit: 4,194,304 pixels', 'FFT 上限为 4,194,304 像素')
            : 'fftshift(fft2(ifftshift(A)))';
    }
    function axis(i: number, d: number) {
        stop();
        if (axes[1 - i] === d) {
            axes[1 - i] = axes[i];
        }
        axes[i] = d;
        indices[axes[0]] = indices[axes[1]] = 0;
        region = undefined;
        dimensions();
        resetFrame(true);
        request();
    }
    input('rowAxis').onchange = () => axis(0, Number(input('rowAxis').value));
    input('colAxis').onchange = () => axis(1, Number(input('colAxis').value));
    on('swap', () => axis(0, axes[1]));
    function step(d: number, n: number, delay = false) {
        if (!el('sliceSlider' + d) || el('numeric').hidden) {
            return;
        }
        animate = d;
        input('playAxis').value = String(d);
        indices[d] = clamp(n, shape[d]);
        input('sliceSlider' + d).value = input('sliceValue' + d).value = String(indices[d] + 1);
        request(delay);
    }
    function stop() {
        clearTimeout(advance);
        playing = false;
        txt('play', tr('▶ Play', '▶ 播放'));
    }
    function play() {
        if (playing) {
            stop();
            return;
        }
        if (el('cine').hidden || !plane) {
            return;
        }
        playing = true;
        txt('play', tr('Ⅱ Pause', 'Ⅱ 暂停'));
        step(animate, (indices[animate] + 1) % shape[animate]);
    }
    on('play', play);
    input('playAxis').onchange = () => {
        stop();
        animate = Number(input('playAxis').value);
        sync();
    };
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            stop();
        }
    });

    function resetFrame(reset = false) {
        clearTimeout(debounce);
        clearTimeout(advance);
        scheduler.invalidate();
        plane = spec = cursor = pinned = undefined;
        samples = new Float64Array(0);
        graph.clear(reset);
        el('frame').hidden = true;
        // Keep the slider still while changing frames, without showing stale statistics.
        el('summary').setAttribute('aria-busy', 'true');
        if (reset) {
            el('summary').hidden = el('tools').hidden = true;
        }
        el('frameStatus').hidden = true;
        el('context').hidden = true;
        for (const id of ['context', 'table', 'chart', 'vector', 'measurement']) {
            el(id).replaceChildren();
        }
        if (dialog('histDialog').open) {
            dialog('histDialog').close();
        }
        filtered = [];
        el('vsResults').replaceChildren();
        if (reset) {
            rowOffset = colOffset = 0;
        }
    }
    function failed(message: string) {
        stop();
        resetFrame();
        el('frameStatus').hidden = false;
        el('summary').hidden = el('tools').hidden = true;
        el('frameStatus').classList.add('error');
        txt('frameHint', message);
        el('retry').hidden = false;
    }
    function request(delay = false) {
        resetFrame();
        if (!shape.length) {
            return;
        }
        const h = shape[axes[0]],
            w = shape[axes[1]];
        const stride = region ? 1 : tools.stride(h, w);
        const next: Spec = {
            variableName: selected,
            revision,
            axes: [...axes],
            indices: [...indices],
            region: region ?? [0, 0, h, w],
            transform,
            stride
        };
        el('region').hidden = stride === 1 && !region;
        el('overview').hidden = !region;
        txt(
            'sampling',
            region
                ? tr('Native tile · ', '原始分辨率 · ') + region[2] + '×' + region[3]
                : tr('Overview · stride ', '概览 · 采样步长 ') + stride
        );
        input('goRow').max = String(h);
        input('goCol').max = String(w);
        el('mode').hidden = !complex();
        if (!complex()) {
            mode = 'real';
        }
        reflectMode();
        el('frameStatus').hidden = false;
        el('frameStatus').classList.remove('error');
        txt('frameHint', tr('Loading plane…', '正在读取平面…'));
        el('retry').hidden = true;
        sync();
        const perform = () => {
            if (value.data && transform === 'none') {
                let inline: Plane | undefined;
                try {
                    inline = tools.inline(value.data, shape, next, complex());
                } catch {
                    /* Request native data if an older preview has an incompatible shape. */
                }
                if (inline) {
                    loaded(inline, next);
                    return;
                }
            }
            scheduler.request(next);
        };
        if (delay) {
            debounce = setTimeout(perform, 60);
        } else {
            perform();
        }
    }
    on('retry', () => request());
    on('inspect', () => {
        stop();
        const h = shape[axes[0]],
            w = shape[axes[1]];
        const r = clamp(Number(input('goRow').value) - 1, h),
            c = clamp(Number(input('goCol').value) - 1, w);
        const rows = Math.min(512, h),
            cols = Math.min(512, w);
        const top = Math.min(h - rows, Math.max(0, r - 256)),
            left = Math.min(w - cols, Math.max(0, c - 256));
        region = [top, left, rows, cols];
        rowOffset = r - top;
        colOffset = c - left;
        request();
    });
    on('overview', () => {
        region = undefined;
        rowOffset = colOffset = 0;
        request();
    });
    input('transform').onchange = () => {
        transform = input('transform').value as Transform;
        locked = false;
        mode = complex() ? 'magnitude' : 'real';
        request();
    };

    function loaded(data: Plane, next: Spec) {
        const h = next.region?.[2] ?? shape[next.axes[0]],
            w = next.region?.[3] ?? shape[next.axes[1]];
        if (data.rows !== Math.ceil(h / next.stride) || data.cols !== Math.ceil(w / next.stride)) {
            failed(tr('Unexpected plane geometry', '返回的矩阵尺寸与请求不符'));
            return;
        }
        spec = next;
        plane = data;
        if (data.complex) {
            el('mode').hidden = false;
        }
        el('frameStatus').hidden = true;
        el('frame').hidden = false;
        display();
        if (playing) {
            advance = setTimeout(
                () => {
                    if (playing) {
                        step(animate, (indices[animate] + 1) % shape[animate]);
                    }
                },
                1000 / Number(input('fps').value)
            );
        }
        if (
            (!value.data || transform !== 'none') &&
            !el('cine').hidden &&
            indices[animate] + 1 < shape[animate] &&
            data.bytes < 8 * 1024 * 1024 &&
            transform === 'none'
        ) {
            const neighbor = next.indices.slice();
            neighbor[animate]++;
            scheduler.request({ ...next, indices: neighbor }, true);
        }
    }

    function plotDistribution() {
        graph.histogram('histogram', 'histStatus', samples, stats.min, stats.max, 64, false);
        if (stats.count) {
            txt('histStatus', stats.min.toFixed(4) + '  –  ' + stats.max.toFixed(4));
        }
    }
    function display() {
        if (!plane || !spec) {
            return;
        }
        const p = plane;
        samples = new Float64Array(p.rows * p.cols);
        preciseWarning = false;
        for (let i = 0; i < samples.length; i++) {
            const s = tools.channel(p, i, mode, log);
            if (typeof s === 'bigint' && !Number.isSafeInteger(Number(s))) {
                preciseWarning = true;
            }
            samples[i] = Number(s);
        }
        stats = tools.stats(samples, p.cols);
        const min = stats.count ? stats.min : 0;
        const max = stats.count ? stats.max : 1;
        const pad = min === max ? Math.max(0.5, Math.abs(min) * 1e-6) : 0;
        span = [min - pad, max + pad];
        if (!locked) {
            windowRange = span;
        }
        const width = span[1] - span[0] || 1;
        input('windowLevel').value = String((1000 * ((windowRange[0] + windowRange[1]) / 2 - span[0])) / width);
        input('windowWidth').value = String((1000 * (windowRange[1] - windowRange[0])) / width);
        pressed('lock', locked);
        classic.windowLabels();
        const modeLabel = el('mode').querySelector('.active')?.textContent || mode;
        const scope = region
            ? tr('Tile', '当前区域')
            : spec.stride > 1
              ? tr('Sampled ×', '采样 ×') + spec.stride
              : tr('Plane', '当前平面');
        txt(
            'scope',
            scope +
                ' · ' +
                p.rows +
                '×' +
                p.cols +
                (p.complex ? ' · ' + modeLabel : '') +
                (log ? ' · log1p |x|' : '') +
                (preciseWarning ? tr(' · Approx. plot/stats, exact table', ' · 统计与图像近似，表格精确') : '')
        );
        el('summary').hidden = false;
        el('summary').setAttribute('aria-busy', 'false');
        classic.statistics(samples, stats, value.memory_mb);
        plotDistribution();
        if (!el('search').hidden) {
            search(false);
        }
        renderView();
        sync();
    }

    function renderView() {
        if (!plane || !spec) {
            return;
        }
        const vector = isVector(),
            grid = vector && !table && !prefs.vectorChart,
            image = !table && !vector;
        el('viewer').hidden = el('tools').hidden = el('image').hidden = !image;
        el('find').hidden = image;
        el('lineBtn').hidden = el('auto').hidden = el('lock').hidden = !image;
        el('table').hidden = !table;
        el('chart').hidden = table || !vector || grid;
        el('gridTab').hidden = !vector;
        el('gridTab').classList.toggle('active', grid);
        pressed('gridTab', grid);
        el('vector').hidden = !grid;
        txt('imageTab', vector ? 'Chart' : 'Image');
        el('imageTab').classList.toggle('active', !table && !grid);
        // The original vector view has Grid and Chart. The exact row/column
        // table is also available from Analysis and through the T shortcut.
        const tableParent = el(vector && !table ? 'advanced' : 'tabs');
        if (el('tableTab').parentElement !== tableParent) {
            tableParent.insertBefore(el('tableTab'), tableParent === el('tabs') ? el('imageTab') : null);
        }
        el('tableTab').classList.toggle('active', table);
        pressed('imageTab', !table && !grid);
        pressed('tableTab', table);
        if (table) {
            drawTable();
        } else if (grid) {
            drawVector();
        } else if (vector) {
            el('chart').replaceChildren();
            graph.profile(el('chart'), samples, (i) => (plane?.rows === 1 ? { r: 0, c: i } : { r: i, c: 0 }));
        } else {
            renderImage();
        }
        inspect(
            pinned || { r: rowOffset < plane.rows ? rowOffset : 0, c: colOffset < plane.cols ? colOffset : 0 },
            false
        );
    }

    function drawVector() {
        const p = plane!;
        const host = el('vector');
        const grid = document.createElement('div');
        grid.className = 'vector-grid';
        const more = button('', append);
        more.className = 'load-more-btn';
        const hits = new Set(filtered.map((point) => point.r * p.cols + point.c));
        let shown = 0;
        function append() {
            const end = Math.min(samples.length, shown + 50);
            for (; shown < end; shown++) {
                const point = p.rows === 1 ? { r: 0, c: shown } : { r: shown, c: 0 };
                const cell = button('', () => inspect(point, true));
                const index = document.createElement('div');
                index.className = 'vector-index';
                index.textContent = '[' + coords(point).slice(1, -1) + ']';
                cell.className = 'vector-item';
                cell.classList.toggle('hit', hits.has(shown));
                cell.title = valueText(point);
                const channel = tools.channel(p, shown, mode, log);
                const text = typeof channel === 'number' && Number.isFinite(channel) && !Number.isInteger(channel)
                    ? (Math.abs(channel) < 1e-4 ? channel.toExponential(3) : channel.toFixed(4))
                    : tools.text(channel);
                cell.append(index, text);
                cell.onmouseenter = () => inspect(point, false);
                cell.oncontextmenu = event => menu(event, point);
                grid.append(cell);
            }
            more.hidden = shown >= samples.length;
            more.textContent = 'Load more (showing ' + shown + '/' + samples.length + ')';
        }
        host.replaceChildren(grid, more);
        append();
    }

    function renderImage() {
        if (plane && !table && !isVector()) {
            graph.render(samples, plane.rows, plane.cols, colors.get(palette)!, windowRange);
            graph.highlight(filtered);
        }
    }

    function setTable(flag: boolean) {
        table = flag;
        graph.setTool('');
        renderView();
        sync();
    }
    on('imageTab', () => {
        if (isVector()) { prefs.vectorChart = true; }
        setTable(false);
    });
    on('gridTab', () => {
        prefs.vectorChart = false;
        setTable(false);
    });
    on('tableTab', () => setTable(true));
    function component() {
        locked = false;
        graph.setTool('');
        display();
    }
    const modes = Array.from(el('mode').querySelectorAll('button'));
    function reflectMode() {
        for (const choice of modes) {
            choice.classList.toggle('active', choice.value === mode);
            choice.setAttribute('aria-pressed', String(choice.value === mode));
        }
    }
    for (const choice of modes) {
        choice.onclick = () => {
            mode = choice.value as Mode;
            reflectMode();
            component();
        };
    }
    on('log', () => {
        log = !log;
        pressed('log', log);
        component();
    });
    input('colormapSelect').onchange = () => {
        palette = input('colormapSelect').value;
        renderImage();
        sync();
    };
    on('auto', () => {
        locked = false;
        display();
    });
    on('lock', () => {
        locked = !locked;
        pressed('lock', locked);
        sync();
    });
    input('windowLevel').oninput = input('windowWidth').oninput = () => {
        const unit = (span[1] - span[0]) / 1000;
        const center = span[0] + Number(input('windowLevel').value) * unit;
        const half = (Number(input('windowWidth').value) * unit) / 2;
        windowRange = [center - half, center + half];
        classic.windowLabels();
        renderImage();
        sync();
    };
    function fullHistogram() {
        if (!plane) {
            return;
        }
        graph.histogram(
            'fullHistogram',
            'binValue',
            samples,
            stats.min,
            stats.max,
            Number(input('bins').value),
            input('logY').checked
        );
        if (!dialog('histDialog').open) {
            dialog('histDialog').showModal();
        }
    }
    input('bins').onchange = input('logY').onchange = fullHistogram;
    on('expandHistogramBtn', fullHistogram);
    on('histogram', fullHistogram);
    on('histClose', () => dialog('histDialog').close());

    function coords(point: Cell) {
        return (
            '(' +
            tools
                .position(spec!, point)
                .map((n) => n + 1)
                .join(', ') +
            ')'
        );
    }
    function valueText(point: Cell) {
        if (!plane) {
            return '';
        }
        const i = point.r * plane.cols + point.c;
        const raw = tools.exact(plane, i);
        return (
            (transform === 'none' ? selected : transform.toUpperCase() + '[' + selected + ']') +
            coords(point) +
            ' = ' +
            raw +
            (plane.complex || log ? '   →   ' + tools.text(samples[i]) : '')
        );
    }
    function inspect(point: Cell, pin: boolean) {
        if (!plane || !spec) {
            return;
        }
        if (pin) {
            pinned = pinned?.r === point.r && pinned?.c === point.c ? undefined : point;
            if (pinned) {
                stop();
            }
        }
        cursor = pinned || point;
        const pos = tools.position(spec, cursor);
        if (pin) {
            input('goRow').value = String(pos[axes[0]] + 1);
            input('goCol').value = String(pos[axes[1]] + 1);
        }
        txt('cursor', (pinned ? '◆ ' : '') + valueText(cursor));
    }

    async function copy(content: string) {
        try {
            await navigator.clipboard.writeText(content);
        } catch {
            const area = document.createElement('textarea');
            area.value = content;
            document.body.append(area);
            area.select();
            try {
                if (!document.execCommand('copy')) {
                    throw new Error();
                }
            } catch {
                txt('cursor', content);
                return;
            } finally {
                area.remove();
            }
        }
        txt('copy', tr('Copied', '已复制'));
        setTimeout(() => txt('copy', tr('Copy', '复制')), 1200);
    }
    on('copy', () => {
        if (cursor) {
            void copy(valueText(cursor));
        }
    });
    function menu(e: MouseEvent, point: Cell) {
        const p = plane;
        if (!p || !spec) {
            return;
        }
        const i = point.r * p.cols + point.c;
        const node = el('context');
        const actions = [
            button(tr('Copy value', '复制原值'), () => void copy(tools.exact(p, i))),
            button(
                tr('Copy displayed value', '复制显示值'),
                () => void copy(tools.text(tools.channel(p, i, mode, log)))
            ),
            button(tr('Copy coordinate', '复制坐标'), () => void copy(coords(point))),
            button(
                tr('Copy row', '复制当前行'),
                () =>
                    void copy(
                        Array.from({ length: p.cols }, (_, j) => tools.exact(p, point.r * p.cols + j)).join('\t')
                    )
            ),
            button(
                tr('Copy column', '复制当前列'),
                () =>
                    void copy(
                        Array.from({ length: p.rows }, (_, j) => tools.exact(p, j * p.cols + point.c)).join('\n')
                    )
            )
        ];
        node.replaceChildren(...actions);
        node.hidden = false;
        node.style.left = Math.max(0, Math.min(e.clientX, innerWidth - node.offsetWidth)) + 'px';
        node.style.top = Math.max(0, Math.min(e.clientY, innerHeight - node.offsetHeight)) + 'px';
    }
    document.addEventListener('click', () => {
        el('context').hidden = true;
    });

    function measure(a: Cell, b: Cell, line: boolean) {
        if (!plane || !spec) {
            return;
        }
        // A drag temporarily pins its first pixel. Release the pin so hovering
        // the resulting profile can inspect any point along the line.
        pinned = undefined;
        inspect(b, false);
        const container = el('measurement');
        const cols = plane.cols;
        container.hidden = false;
        const summary =
            (line ? tr('Profile', '剖面') : 'ROI') +
            '  ' +
            coords(a) +
            ' → ' +
            coords(b) +
            (spec.stride > 1 ? '  · ' + tr('sample stride ', '采样步长 ') + spec.stride : '');
        container.textContent = summary + '\n';
        if (line) {
            const points = tools.line(a, b);
            graph.profile(
                container,
                Float64Array.from(points, (p) => samples[p.r * cols + p.c]),
                (i) => points[i]
            );
            container.append(
                button(tr('Copy profile', '复制剖面'), () => void copy(points.map((p) => valueText(p)).join('\n')))
            );
        } else {
            const s = tools.stats(samples, cols, a, b);
            const fmt = (v: number) => (s.count ? String(Number(v.toPrecision(8))) : '—');
            const report =
                'N ' +
                s.count +
                '   min ' +
                fmt(s.min) +
                '   max ' +
                fmt(s.max) +
                '   μ ' +
                fmt(s.mean) +
                '   σ ' +
                fmt(s.std) +
                '   NaN ' +
                s.nan +
                '   Inf ' +
                s.inf;
            container.append(
                report + '\n',
                button(tr('Copy ROI', '复制 ROI'), () => void copy(summary + '\n' + report))
            );
        }
        container.append(button(tr('Clear', '清除'), () => graph.setTool('')));
    }

    function drawTable() {
        if (!plane || !spec || !table) {
            return;
        }
        const p = plane;
        const holder = el('table');
        const rowCount = 40,
            colCount = 20;
        rowOffset = clamp(rowOffset, p.rows);
        colOffset = clamp(colOffset, p.cols);
        const startR = rowOffset;
        const startC = Math.floor(colOffset / colCount) * colCount;
        const rowEnd = Math.min(startR + rowCount, p.rows),
            colEnd = Math.min(startC + colCount, p.cols);
        const nav = document.createElement('div');
        nav.className = 'row';
        const pager = (r: boolean, start: number, end: number, limit: number) => {
            if (!start && end === limit) {
                return;
            }
            const jump = (index: number) => {
                if (r) {
                    rowOffset = index;
                } else {
                    colOffset = index;
                }
                drawTable();
            };
            const prev = button('‹', () => jump(start - (r ? rowCount : colCount)));
            const next = button('›', () => jump(end));
            prev.disabled = !start;
            next.disabled = end >= limit;
            const label = r ? tr('Rows', '行') : tr('Cols', '列');
            prev.title = label + ' −';
            next.title = label + ' +';
            const box = document.createElement('input');
            box.type = 'number';
            box.min = '1';
            box.max = String(limit);
            box.className = 'index';
            box.value = String(start + 1);
            box.onchange = () => jump(Number(box.value) - 1);
            if (r) {
                box.id = 'gotoTableRow';
                nav.append(label, box, '/ ' + limit);
            } else {
                nav.append(label, prev, box, '– ' + end + ' / ' + limit, next);
            }
        };
        pager(true, startR, rowEnd, p.rows);
        pager(false, startC, colEnd, p.cols);
        const scroll = document.createElement('div'),
            grid = document.createElement('table');
        scroll.className = 'scroller';
        grid.className = 'data-table';
        const head = grid.createTHead().insertRow();
        const header = (row: HTMLTableRowElement, label: string) => {
            const th = document.createElement('th');
            th.textContent = label;
            row.append(th);
        };
        header(head, 'D' + (axes[0] + 1) + ' / D' + (axes[1] + 1));
        for (let c = startC; c < colEnd; c++) {
            header(head, String((region?.[1] ?? 0) + c * spec.stride + 1));
        }
        const body = grid.createTBody();
        const hits = new Set(filtered.map((point) => point.r * p.cols + point.c));
        // Fixed row heights plus two spacers keep the actual scroll range, without
        // creating thousands of DOM nodes when scrolling through a tall plane.
        const stride = spec.stride;
        const rowHeight = 32;
        const spacer = (rows: number) => {
            if (rows < 1) {
                return;
            }
            const row = body.insertRow(),
                cell = row.insertCell();
            cell.colSpan = colEnd - startC + 1;
            cell.className = 'spacer';
            cell.style.height = rows * rowHeight + 'px';
        };
        let first = -1;
        function renderRows() {
            if (!scroll.isConnected) {
                return;
            }
            const viewport = Math.floor(scroll.scrollTop / rowHeight);
            const from = Math.max(0, viewport - 10);
            const to = Math.min(
                p.rows,
                viewport + Math.max(rowCount, Math.ceil(scroll.clientHeight / rowHeight) + 12)
            );
            const box = input('gotoTableRow');
            if (box && box !== document.activeElement) {
                box.value = String(viewport + 1);
            }
            rowOffset = viewport;
            if (first === from && first > 0) {
                return;
            }
            first = from;
            body.replaceChildren();
            spacer(from);
            for (let r = from; r < to; r++) {
                const row = body.insertRow();
                header(row, String((region?.[0] ?? 0) + r * stride + 1));
                for (let c = startC; c < colEnd; c++) {
                    const cell = row.insertCell(),
                        i = r * p.cols + c;
                    cell.textContent = tools.text(tools.channel(p, i, mode, log));
                    cell.title = valueText({ r, c });
                    cell.classList.toggle('hit', hits.has(i));
                    cell.classList.toggle('marked', pinned?.r === r && pinned.c === c);
                    cell.onmouseenter = () => inspect({ r, c }, false);
                    cell.onclick = () => {
                        inspect({ r, c }, true);
                        grid.querySelector('.marked')?.classList.remove('marked');
                        cell.classList.toggle('marked', !!pinned);
                    };
                    cell.oncontextmenu = (e) => {
                        e.preventDefault();
                        menu(e, { r, c });
                    };
                }
            }
            spacer(p.rows - to);
        }
        scroll.append(grid);
        holder.replaceChildren(nav, scroll);
        spacer(p.rows);
        scroll.scrollTop = startR * rowHeight;
        renderRows();
        let tick = 0;
        scroll.onscroll = () => {
            if (!tick) {
                tick = requestAnimationFrame(() => {
                    tick = 0;
                    renderRows();
                });
            }
        };
        grid.querySelector('.marked')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }

    function search(redraw = true) {
        const result = el('vsResults');
        result.replaceChildren();
        filtered = [];
        const expression = input('vsInput').value.trim();
        const cond = tools.condition(expression);
        if (!plane || !cond) {
            if (expression) {
                result.textContent = tr('Invalid expression', '表达式无效');
            }
        } else {
            const p = plane;
            let matches = 0;
            for (let i = 0; i < samples.length; i++) {
                if (cond(tools.channel(p, i, mode, log))) {
                    matches++;
                    if (filtered.length < 500) {
                        filtered.push({ r: Math.floor(i / p.cols), c: i % p.cols });
                    }
                }
            }
            result.append(
                tr('Displayed plane · ', '当前显示平面 · ') +
                    matches +
                    tr(' matches', ' 个匹配') +
                    (matches > 500 ? tr(' · first 500', ' · 前 500 个') : ''),
                document.createElement('br')
            );
            for (const point of filtered) {
                result.append(
                    button(coords(point), () => {
                        rowOffset = point.r;
                        colOffset = point.c;
                        pinned = undefined;
                        inspect(point, true);
                        setTable(true);
                    })
                );
            }
        }
        graph.highlight(filtered);
        if (table && redraw) {
            drawTable();
        } else if (redraw && isVector() && !prefs.vectorChart) {
            drawVector();
        }
    }
    function toggleSearch() {
        el('search').hidden = !el('search').hidden;
        if (el('search').hidden) {
            input('vsInput').value = '';
            search();
        } else {
            input('vsInput').focus();
        }
    }
    on('vsCloseBtn', toggleSearch);
    on('valueSearchBtn', toggleSearch);
    on('find', toggleSearch);
    on('vsGoBtn', search);
    input('vsInput').onkeydown = (e) => {
        if (e.key === 'Enter') {
            search();
        }
    };

    on('wholeBtn', () => {
        stop();
        input('wholeBtn').disabled = true;
        txt('wholeStats', tr('Scanning original variable…', '正在扫描原始变量…'));
        send({ command: 'loadStats', variableName: selected, revision, requestId: ++statsRequest });
        scanTimer = setTimeout(() => {
            statsRequest++;
            input('wholeBtn').disabled = false;
            txt('wholeStats', tr('Scan timed out', '统计超时'));
        }, 300000);
    });
    function wholeStats(message: Extract<ExtensionToWebview, { command: 'statsLoaded' }>) {
        if (
            message.revision !== revision ||
            message.variableName !== selected ||
            message.requestId !== statsRequest
        ) {
            return;
        }
        clearTimeout(scanTimer);
        input('wholeBtn').disabled = false;
        const s = message.statistics;
        if (!message.success || !s) {
            txt('wholeStats', message.error || tr('Scan failed', '统计失败'));
            return;
        }
        const scope = value.complex
            ? tr('Original · magnitude', '原变量 · 幅值')
            : tr('Original variable', '原变量');
        const meta = s as Record<string, unknown>;
        const sample = meta.sampling
            ? tr(' · Estimated ', ' · 估计值 ') +
              meta.sampling +
              ' ' +
              meta.sample_size +
              '/' +
              meta.population_size
            : '';
        const counts = meta.counts_exact ? tr(' · Exact counts', ' · 计数精确') : '';
        const summary = [
            scope + sample + counts,
            'min ' +
                (s.min ?? '—') +
                '    max ' +
                (s.max ?? '—') +
                '    μ ' +
                (s.mean ?? '—') +
                '    σ ' +
                (s.std ?? '—'),
            'NaN ' +
                (s.nan_count ?? '—') +
                '    Inf ' +
                (s.inf_count ?? '—') +
                (s.sparsity !== undefined && s.sparsity !== null
                    ? tr('    Sparsity ', '    稀疏度 ') + (s.sparsity * 100).toFixed(4) + '%'
                    : ''),
            Object.entries(s.percentiles || {})
                .map(([k, n]) => k + ' ' + (n ?? '—'))
                .join('    ')
        ];
        txt('wholeStats', summary.join('\n'));
    }

    txt('version', version);
    const themes = Array.from(el('settings').querySelectorAll<HTMLButtonElement>('.theme-option'));
    function applyTheme(theme: string) {
        document.body.classList.toggle('theme-light', theme === 'light');
        document.body.classList.toggle('theme-dark', theme === 'dark');
        for (const choice of themes) {
            choice.classList.toggle('active', choice.dataset.theme === theme);
            choice.setAttribute('aria-pressed', String(choice.dataset.theme === theme));
        }
    }
    applyTheme(prefs.theme || 'auto');
    for (const choice of themes) {
        choice.onclick = () => {
            prefs.theme = choice.dataset.theme || 'auto';
            applyTheme(prefs.theme);
            vscode.setState(prefs);
            if (plane) {
                renderView();
                plotDistribution();
            }
        };
    }
    on('settingsBtn', () => dialog('settings').showModal());
    on('closeSettingsBtn', () => dialog('settings').close());
    dialog('settings').onclick = event => {
        if (event.clientX < dialog('settings').getBoundingClientRect().left) {
            dialog('settings').close();
        }
    };
    const repo = 'https://github.com/MaiwulanjiangMaiming/MatrixSpy';
    for (const [id, url] of Object.entries({
        githubLink: repo,
        starLink: repo,
        feedbackLink: repo + '/issues',
        contactLink: 'https://mail.google.com/mail/?view=cm&fs=1&to=mawlan.momin@gmail.com&su=MatrixSpy%20Feedback'
    })) {
        el(id).onclick = event => {
            event.preventDefault();
            send({ command: 'openExternal', url });
        };
    }
    on('exportBtn', () => {
        stop();
        const selection = selected ? (shape.length ? view() : { variableName: selected }) : undefined;
        send({ command: 'exportData', revision, view: selection });
    });

    document.addEventListener('keydown', (e) => {
        if (
            e.defaultPrevented ||
            e.metaKey ||
            e.ctrlKey ||
            e.altKey ||
            el('numeric').hidden ||
            el('preview').hidden ||
            dialog('settings').open ||
            dialog('histDialog').open ||
            (e.target instanceof HTMLElement &&
                (e.target.matches('input,textarea,select,[contenteditable]') ||
                    (e.target.matches('button') && e.key === ' ')))
        ) {
            return;
        }
        switch (e.key.toLowerCase()) {
            case 'arrowright':
            case ']':
                stop();
                step(animate, indices[animate] + 1);
                break;
            case 'arrowleft':
            case '[':
                stop();
                step(animate, indices[animate] - 1);
                break;
            case ' ':
                play();
                break;
            case 't':
                setTable(!table);
                break;
            case 'i':
                setTable(false);
                break;
            case '+':
            case '=':
                graph.zoom(1.5);
                break;
            case '-':
            case '_':
                graph.zoom(1 / 1.5);
                break;
            case '0':
                graph.zoom(0);
                break;
            case 'c': {
                const names = [...colors.keys()];
                palette = names[(names.indexOf(palette) + (e.shiftKey ? -1 : 1) + names.length) % names.length];
                input('colormapSelect').value = palette;
                renderImage();
                sync();
                break;
            }
            case 'escape':
                graph.setTool('');
                el('context').hidden = true;
                if (!el('search').hidden) {
                    toggleSearch();
                }
                pinned = undefined;
                stop();
                break;
            default:
                return;
        }
        e.preventDefault();
    });

    function notice(title: string, message = '', progress = false, retryable = false) {
        stop();
        resetFrame(true);
        el('welcome').hidden = true;
        el('notice').hidden = false;
        el('notice').classList.toggle('error', retryable);
        el('notice').querySelector('.success-icon')!.textContent = retryable ? '⚠️' : '⏳';
        el('preview').hidden = true;
        el('retryFile').hidden = !retryable;
        input('exportBtn').disabled = true;
        txt('statusTitle', title);
        txt('statusText', message);
        el('progress').hidden = !progress;
    }
    on('retryFile', () => {
        notice(tr('Reading MAT file…', '正在读取 MAT 文件…'), '', true);
        (el('progress') as HTMLProgressElement).removeAttribute('value');
        send({ command: 'ready' });
    });
    function fileLoaded(m: Extract<ExtensionToWebview, { command: 'fileLoaded' }>) {
        if (m.revision < revision) {
            return;
        }
        if (!m.data.success || !m.data.data) {
            notice(tr('Could not open file', '无法打开文件'), m.data.error, false, true);
            return;
        }
        file = m.data;
        revision = m.revision;
        selected = '';
        stop();
        scheduler.clear();
        tree.load(file);
        txt('fileInfo', [file.version, file.file_path].filter(Boolean).join(' · '));
        el('fileInfo').title = file.file_path || '';
        colors = new Map(Object.entries(palettes));
        for (const [key, points] of Object.entries(m.customColormaps || {})) {
            if (tools.validPalette(points)) {
                colors.set(key, points);
            }
        }
        el('colormapSelect').replaceChildren();
        for (const key of colors.keys()) {
            option('colormapSelect', key === 'rdbu' ? 'RdBu' : key[0]?.toUpperCase() + key.slice(1), key);
        }
        if (prefs.view?.colormap && colors.has(prefs.view.colormap)) {
            palette = prefs.view.colormap;
        }
        if (!colors.has(palette)) {
            palette = 'grayscale';
        }
        input('colormapSelect').value = palette;
        const saved =
            prefs.path === file.file_path && prefs.view && tree.resolve(prefs.view.variableName) !== undefined;
        const keys = Object.keys(m.data.data);
        const first =
            keys.find((k) => m.data.data?.[k]?._type === 'ndarray' && !m.data.data[k]?.shape?.includes(0)) ||
            keys[0];
        if (saved && prefs.view) {
            select(prefs.view.variableName, prefs);
        } else if (first && prefs.path === file.file_path && prefs.view) {
            // After a rename/delete the old selection may no longer exist.
            select(first);
        } else if (first) {
            notice('');
            el('notice').hidden = true;
            el('welcome').hidden = false;
            input('exportBtn').disabled = false;
            if (narrow()) {
                setSidebar(true);
            }
        } else {
            notice(tr('No variables', '没有变量'));
            input('exportBtn').disabled = true;
        }
    }
    window.addEventListener('message', (event: MessageEvent<ExtensionToWebview>) => {
        const m = event.data;
        if (!m) {
            return;
        }
        try {
            switch (m.command) {
                case 'fileLoaded':
                    fileLoaded(m);
                    break;
                case 'sliceLoaded':
                    scheduler.receive(m);
                    break;
                case 'statsLoaded':
                    wholeStats(m);
                    break;
                case 'showVariable':
                    select(m.variableName);
                    break;
                case 'loadingStart':
                    notice(m.message, '', true);
                    break;
                case 'loadingProgress':
                    (el('progress') as HTMLProgressElement).value = m.progress;
                    txt('statusText', m.stage.replace(/_/g, ' ') + ' · ' + Math.round(m.progress) + '%');
                    break;
                case 'error':
                    notice(tr('Could not load data', '读取失败'), m.error, false, m.retryable);
                    break;
            }
        } catch (error) {
            notice(
                tr('Unable to display variable', '无法显示变量'),
                error instanceof Error ? error.message : String(error)
            );
        }
    });
    window.addEventListener('unload', () => {
        stop();
        clearTimeout(debounce);
        clearTimeout(scanTimer);
        scheduler.clear();
    });
    send({ command: 'ready' });
}
