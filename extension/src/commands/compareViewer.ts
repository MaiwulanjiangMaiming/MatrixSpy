/// <reference lib="dom" />
/* eslint-env browser */
import * as crypto from 'crypto';
import type { CompareResult, Difference } from '../ipc/PythonBridge';
import { Mode, Plane, Payload, planeTools, paint } from '../webview/plane';

export type CompareRequest =
    | { id: number; command: 'compare'; atol: number; rtol: number; equal_nan: boolean }
    | {
          id: number;
          command: 'pair';
          variable: string;
          indices: number[];
          axes: number[];
          region: number[];
          stride: number;
      };

type Reply = { id: number } & (
    | { command: 'summary'; names: string[]; summary: CompareResult }
    | { command: 'pair'; payloads: Payload[] }
    | { command: 'error'; error: string }
);

interface Policy {
    atol: number;
    rtol: number;
    equal_nan: boolean;
}

/** Use the original complex vector for the difference even in phase display. */
export function compareSample(a: Plane, b: Plane, i: number, policy: Policy) {
    function delta(j: number) {
        const x = a.buffer[j],
            y = b.buffer[j];
        if (typeof x === 'bigint' && typeof y === 'bigint') {
            return Number(y - x);
        }
        if (x === y || (policy.equal_nan && Number.isNaN(x) && Number.isNaN(y))) {
            return 0;
        }
        return Number(y) - Number(x);
    }
    const abs = a.complex ? Math.hypot(delta(i * 2), delta(i * 2 + 1)) : Math.abs(delta(i));
    const ref = a.complex
        ? Math.hypot(Number(a.buffer[i * 2]), Number(a.buffer[i * 2 + 1]))
        : Math.abs(Number(a.buffer[i]));
    const tolerance = policy.atol + (Number.isFinite(ref) ? policy.rtol * ref : 0);
    const relative = ref && Number.isFinite(ref) ? abs / ref : abs === 0 ? 0 : NaN;
    return { abs, relative, outside: !Number.isFinite(abs) || abs > tolerance };
}

function compareClient(
    makeTools: typeof planeTools,
    raster: typeof paint,
    diff: typeof compareSample,
    zh: boolean
) {
    const tools = makeTools();
    const api = (
        window as unknown as { acquireVsCodeApi(): { postMessage(m: CompareRequest): void } }
    ).acquireVsCodeApi();
    const el = (id: string) => document.getElementById(id)!;
    const field = (id: string) => el(id) as HTMLInputElement;
    const select = el('variables') as HTMLSelectElement;
    const label = (id: string, v: string) => {
        el(id).textContent = v;
    };
    const tr = (en: string, cn: string) => (zh ? cn : en);
    const number = (v?: number | null) =>
        v === null || v === undefined ? '—' : Number.isFinite(v) ? String(Number(v.toPrecision(6))) : '—';
    const icons = [
        tr('Modified', '有差异'),
        tr('Only A', '仅 A'),
        tr('Only B', '仅 B'),
        tr('Equal', '相同'),
        tr('Unsupported', '无法比较'),
        tr('Failed', '失败')
    ];
    const canvases = Array.from(document.querySelectorAll('canvas'));
    const palette = tools.lut([
        [0, 14, 23, 37],
        [0.55, 50, 146, 160],
        [1, 241, 243, 176]
    ]);
    const heat = tools.lut([
        [0, 20, 23, 37],
        [0.55, 193, 63, 64],
        [1, 255, 238, 141]
    ]);
    let id = 0,
        shape: number[] = [],
        axes = [0, 1],
        indices: number[] = [],
        region: number[] = [];
    let stride = 1,
        pair: Plane[] = [],
        row = 0,
        col = 0;
    let summary: CompareResult;
    let detail: Difference | undefined;
    let policy: Policy;
    const coords = (p: number[]) => p.map((n) => n + 1).join(', ');
    function clear() {
        el('plots').hidden = true;
        label('values', '');
        label('status', '');
        pair = [];
        id++;
    }
    function compare() {
        const atol = field('atol').valueAsNumber,
            rtol = field('rtol').valueAsNumber;
        if (![atol, rtol].every((n) => Number.isFinite(n) && n >= 0)) {
            label('status', tr('Enter nonnegative tolerances.', '请输入非负容差。'));
            return;
        }
        clear();
        el('results').hidden = true;
        label('status', tr('Comparing…', '正在比较…'));
        policy = { atol, rtol, equal_nan: field('nan').checked };
        api.postMessage({ id, command: 'compare', ...policy });
    }
    function load() {
        clear();
        const zoom = Number(field('zoom').value);
        const [h, w] = axes.map((k) => Math.ceil(shape[k] / zoom));
        const starts = [row, col].map((n, i) =>
            Math.max(0, Math.min(n - Math.floor([h, w][i] / 2), shape[axes[i]] - [h, w][i]))
        );
        region = [...starts, h, w];
        stride = tools.stride(h, w);
        label('status', tr('Reading planes…', '正在读取平面…'));
        api.postMessage({ command: 'pair', id, variable: select.value, axes, indices, region, stride });
    }
    function dimensions() {
        const panel = el('dimensions');
        panel.replaceChildren();
        axes.forEach((axis, k) => {
            const line = document.createElement('label');
            line.textContent = k ? tr('Columns ', '列 ') : tr('Rows ', '行 ');
            const pick = document.createElement('select');
            shape.forEach((n, i) => pick.add(new Option('D' + (i + 1) + ' · ' + n, String(i))));
            pick.value = String(axis);
            pick.onchange = () => {
                const next = Number(pick.value);
                indices[axes[0]] = row;
                indices[axes[1]] = col;
                if (next === axes[1 - k]) {
                    axes[1 - k] = axis;
                }
                axes[k] = next;
                row = indices[axes[0]];
                col = indices[axes[1]];
                dimensions();
            };
            line.append(pick);
            panel.append(line);
        });
        shape.forEach((n, i) => {
            if (axes.includes(i)) {
                return;
            }
            const line = document.createElement('label');
            line.textContent = 'D' + (i + 1) + ' ';
            const input = document.createElement('input');
            input.type = 'number';
            input.min = '1';
            input.max = String(n);
            input.value = String(indices[i] + 1);
            input.onchange = () => {
                if (!input.checkValidity() || !input.value) {
                    input.value = String(indices[i] + 1);
                    return;
                }
                indices[i] = input.valueAsNumber - 1;
                load();
            };
            line.append(input, ' / ' + n);
            panel.append(line);
        });
        load();
    }
    const jump = (point?: number[]) => {
        if (!point) {
            return;
        }
        indices = [...Array(shape.length - point.length).fill(0), ...point];
        row = indices[axes[0]];
        col = indices[axes[1]];
        let zoom = 1;
        while (tools.stride(...([0, 1].map((i) => Math.ceil(shape[axes[i]] / zoom)) as [number, number])) > 1) {
            zoom *= 2;
        }
        const selector = el('zoom') as HTMLSelectElement;
        if (zoom > 32 && !Array.from(selector.options).some((opt) => opt.value === String(zoom))) {
            selector.add(new Option(zoom + '×', String(zoom)));
        }
        selector.value = String(zoom);
        dimensions();
    };
    function overview(groups: string[][]) {
        const totals = el('totals');
        const rows = el('comparisonRows') as HTMLTableSectionElement;
        const classes = ['modified', 'deleted', 'added', 'unchanged', 'unsupported', 'failed'];
        totals.replaceChildren();
        rows.replaceChildren();
        for (const i of [2, 1, 0, 3, 4, 5]) {
            if (i >= 4 && !groups[i].length) {
                continue;
            }
            const card = document.createElement('div'), count = document.createElement('div');
            card.className = 'summary-card ' + classes[i];
            count.className = 'count';
            count.textContent = String(groups[i].length);
            card.append(count, icons[i]);
            totals.append(card);
        }
        let group = 0, index = 0;
        function nextPage() {
            let remaining = 100;
            while (group < groups.length && remaining > 0) {
                if (index >= groups[group].length) {
                    group++;
                    index = 0;
                    continue;
                }
                const name = groups[group][index++];
                const d = Object.prototype.hasOwnProperty.call(summary.diff_details, name)
                    ? summary.diff_details[name] : undefined;
                const row = rows.insertRow();
                row.insertCell().textContent = name;
                const badge = document.createElement('span');
                badge.className = 'badge ' + classes[group];
                badge.textContent = icons[group];
                row.insertCell().append(badge);
                row.insertCell().textContent = d?.note || (d?.mismatch_count !== undefined
                    ? tr('Outside tolerance ', '超差 ') + d.mismatch_count + ' · max |Δ| ' + number(d.diff_abs_max)
                    : icons[group]);
                const action = row.insertCell();
                if (d?.mismatch_count !== undefined && d.shape?.every(n => n > 0)) {
                    const button = document.createElement('button');
                    button.textContent = tr('View Diff', '查看差异');
                    button.onclick = () => {
                        select.value = name;
                        choose();
                        el('details').scrollIntoView?.({ block: 'start' });
                    };
                    action.append(button);
                } else {
                    action.textContent = '—';
                }
                remaining--;
            }
            el('loadRows').hidden = rows.rows.length === select.options.length;
        }
        el('loadRows').onclick = nextPage;
        nextPage();
    }
    function choose() {
        clear();
        detail = Object.prototype.hasOwnProperty.call(summary.diff_details, select.value)
            ? summary.diff_details[select.value]
            : undefined;
        const d = detail;
        const numeric = d?.shape && d.mismatch_count !== undefined && d.shape.every((n) => n > 0);
        el('view').hidden = !numeric;
        const dims =
            d?.shape?.join('×') ?? [d?.shape1?.join('×'), d?.shape2?.join('×')].filter(Boolean).join(' → ');
        const type = d?.dtype1 === d?.dtype2 ? d?.dtype1 : [d?.dtype1, d?.dtype2].join(' → ');
        label(
            'details',
            [
                dims,
                type,
                d?.note,
                d?.mismatch_count !== undefined
                    ? tr('Outside tolerance ', '超差 ') +
                      d.mismatch_count +
                      ' · max |Δ| ' +
                      number(d.diff_abs_max) +
                      ' · mean |Δ| ' +
                      number(d.diff_abs_mean) +
                      ' · max |Δ|/|A| ' +
                      number(d.relative_max) +
                      ' · ' +
                      tr('nonfinite ', '非有限值差异 ') +
                      (d.nonfinite_mismatch_count ?? 0)
                    : ''
            ]
                .filter(Boolean)
                .join('   ·   ')
        );
        if (!numeric || !d?.shape) {
            return;
        }
        shape = [...Array(Math.max(0, 2 - d.shape.length)).fill(1), ...d.shape];
        axes = [0, 1];
        indices = shape.map(() => 0);
        row = col = 0;
        el('maximum').hidden = !d.max_index;
        el('invalid').hidden = !d.first_nonfinite_index;
        field('zoom').value = '1';
        field('mode').value = d.dtype1?.startsWith('complex') ? 'magnitude' : 'real';
        field('low').value = field('high').value = '';
        dimensions();
    }
    function cursor(r: number, c: number) {
        if (!pair.length) {
            return;
        }
        const [a, b] = pair;
        r = Math.max(0, Math.min(a.rows - 1, r));
        c = Math.max(0, Math.min(a.cols - 1, c));
        row = region[0] + r * stride;
        col = region[1] + c * stride;
        const position = indices.slice();
        position[axes[0]] = row;
        position[axes[1]] = col;
        const i = r * a.cols + c,
            delta = diff(a, b, i, policy);
        label(
            'values',
            '(' +
                coords(position) +
                ')    A = ' +
                tools.exact(a, i) +
                '    B = ' +
                tools.exact(b, i) +
                '    |Δ| = ' +
                number(delta.abs) +
                '    |Δ| / |A| = ' +
                number(delta.relative) +
                (delta.outside ? tr('   ✕ Outside tolerance', '   ✕ 超差') : '   ✓')
        );
        for (const canvas of canvases) {
            const mark = canvas.nextElementSibling as HTMLElement;
            mark.style.left = ((c + 0.5) * 100) / a.cols + '%';
            mark.style.top = ((r + 0.5) * 100) / a.rows + '%';
        }
    }
    function draw() {
        if (!pair.length) {
            return;
        }
        const [a, b] = pair,
            n = a.rows * a.cols;
        const arrays = canvases.map(() => new Float64Array(n));
        const mode = field('mode').value as Mode;
        const metric = field('metric').value;
        let min = Infinity,
            max = -Infinity,
            peak = 0;
        for (let i = 0; i < n; i++) {
            for (let k = 0; k < 2; k++) {
                const v = Number(tools.channel(pair[k], i, mode, false));
                arrays[k][i] = v;
                if (Number.isFinite(v)) {
                    min = Math.min(min, v);
                    max = Math.max(max, v);
                }
            }
            const d = diff(a, b, i, policy);
            const v = metric === 'outside' ? Number(d.outside) : metric === 'abs' ? d.abs : d.relative;
            arrays[2][i] = v;
            if (Number.isFinite(v)) {
                peak = Math.max(peak, v);
            }
        }
        if (!Number.isFinite(min)) {
            min = 0;
            max = 1;
        }
        const low = field('low').valueAsNumber,
            high = field('high').valueAsNumber;
        if (high > low) {
            min = low;
            max = high;
        }
        label(
            'status',
            tr('A/B range ', 'A/B 范围 ') +
                number(min) +
                ' … ' +
                number(max) +
                '   ·   Δ 0 … ' +
                number(peak) +
                (stride > 1 ? tr('   ·   Sample stride ', '   ·   采样步长 ') + stride : '')
        );
        canvases.forEach((canvas, k) => {
            canvas.width = a.cols;
            canvas.height = a.rows;
            const ctx = canvas.getContext('2d')!;
            const pixels = ctx.createImageData(a.cols, a.rows);
            pixels.data.set(raster(arrays[k], k === 2 ? heat : palette, k === 2 ? [0, peak] : [min, max]));
            ctx.putImageData(pixels, 0, 0);
        });
        el('plots').hidden = false;
        cursor(Math.floor((row - region[0]) / stride), Math.floor((col - region[1]) / stride));
    }

    canvases.forEach((canvas) => {
        canvas.onpointermove = (e) => {
            const rect = canvas.getBoundingClientRect();
            cursor(
                Math.floor(((e.clientY - rect.top) * canvas.height) / rect.height),
                Math.floor(((e.clientX - rect.left) * canvas.width) / rect.width)
            );
        };
        canvas.onclick = () => {
            if (Number(field('zoom').value) > 1) {
                load();
            }
        };
    });
    el('run').onclick = compare;
    select.onchange = choose;
    el('maximum').onclick = () => jump(detail?.max_index);
    el('invalid').onclick = () => jump(detail?.first_nonfinite_index);
    el('zoom').onchange = load;
    for (const key of ['low', 'high', 'mode', 'metric']) {
        el(key).onchange = draw;
    }
    window.addEventListener('message', (event: MessageEvent<Reply>) => {
        const m = event.data;
        if (!m || m.id !== id) {
            return;
        }
        try {
            if (m.command === 'error') {
                label('status', m.error);
                return;
            }
            if (m.command === 'summary') {
                summary = m.summary;
                const groups = [
                    summary.modified,
                    summary.deleted,
                    summary.added,
                    summary.unchanged,
                    summary.uncomparable,
                    summary.failed
                ];
                label('names', 'A  ' + m.names[0] + '     ↔     B  ' + m.names[1]);
                select.replaceChildren();
                groups.forEach((group, i) =>
                    group.forEach((name) => select.add(new Option(icons[i] + '   ·   ' + name, name)))
                );
                overview(groups);
                el('results').hidden = false;
                choose();
            } else {
                const decoded = m.payloads.map(tools.decode);
                const [a, b] = decoded;
                if (a.rows !== b.rows || a.cols !== b.cols || a.complex !== b.complex) {
                    throw new Error('Incompatible planes');
                }
                pair = decoded;
                draw();
            }
        } catch (e) {
            label('status', String(e));
        }
    });
    compare();
}

export function compareHtml(zh: boolean) {
    const nonce = crypto.randomBytes(16).toString('base64');
    const t = (en: string, cn: string) => (zh ? cn : en);
    const script =
        '(' +
        compareClient.toString() +
        ')(' +
        [planeTools, paint, compareSample].map((fn) => fn.toString()).join(',') +
        ',' +
        zh +
        ');';
    return `<!doctype html><html lang="${zh ? 'zh' : 'en'}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style nonce="${nonce}">
*{box-sizing:border-box}[hidden]{display:none!important}
body{padding:20px;max-width:1550px;margin:auto;font:var(--vscode-font-size) var(--vscode-font-family);line-height:1.6}
h2{font-size:1.45em;letter-spacing:-.02em;margin:0 0 8px}
#totals{display:flex;gap:12px;flex-wrap:wrap;margin:16px 0}
.summary-card{flex:1 0 88px;padding:12px;text-align:center;background:var(--vscode-editorWidget-background,var(--vscode-input-background));border:1px solid var(--vscode-panel-border);border-radius:8px;font-size:.9em;color:var(--vscode-descriptionForeground)}
.added{--status:#4ec9b0}.deleted,.failed{--status:#f44747}.modified{--status:#dcdcaa}
.unchanged{--status:var(--vscode-descriptionForeground)}.unsupported{--status:var(--vscode-editorWarning-foreground,#e79942)}
body.vscode-light .added{--status:#157450}body.vscode-light .modified{--status:#805909}
.count{font-size:1.8em;font-weight:700;color:var(--status)}
.badge{background:color-mix(in srgb,var(--status) 16%,transparent);color:var(--status);padding:3px 7px;border-radius:5px;white-space:nowrap}
.summary-table{max-height:28vh;overflow:auto}
table{width:100%;border-collapse:collapse;text-align:left;font-size:.92em}
th,td{padding:6px 9px;border-bottom:1px solid var(--vscode-panel-border);overflow-wrap:anywhere}
th{position:sticky;top:0;background:var(--vscode-editorWidget-background,var(--vscode-input-background))}
tr:hover{background:var(--vscode-list-hoverBackground)}
td button{white-space:nowrap}
.row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:12px 0}
button,input,select{font:inherit;padding:4px 7px;color:var(--vscode-input-foreground);background:var(--vscode-input-background);border:1px solid var(--vscode-panel-border);border-radius:4px;max-width:100%}
button{cursor:pointer;background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground)}
button:hover{background:var(--vscode-button-hoverBackground)}#run{background:var(--vscode-button-background);color:var(--vscode-button-foreground)}
input[type=number]{width:7em}
#names,#values,#details,#status,#totals{overflow-wrap:anywhere;white-space:pre-wrap}
#results{margin-top:15px;border-block-start:1px solid var(--vscode-panel-border);padding-top:10px}
#plots{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;align-items:start}
figure{margin:0}figure div{position:relative;overflow:hidden;background:#131725}
figure span{pointer-events:none;position:absolute;transform:translate(-50%,-50%);height:13px;width:13px;border:1px solid white;border-radius:50%;box-shadow:0 0 0 1px #121722}
canvas{image-rendering:pixelated;display:block;width:100%;cursor:crosshair}
#values{font-family:var(--vscode-editor-font-family);padding-block:10px;position:sticky;top:0;background:var(--vscode-editor-background);z-index:1}
#status,small,#details{color:var(--vscode-descriptionForeground)}
@media(max-width:850px){#plots{grid-template-columns:repeat(2,minmax(0,1fr))}figure:last-child{grid-column:span 2;width:75%;margin:auto}}
@media(max-width:430px){body{padding:10px}#plots{display:block}figure:last-child{width:100%}}
</style></head><body>
<h2>${t('Compare MAT files', '比较 MAT 文件')}</h2>
<div id="names"></div><div class="row">
<label>atol <input id="atol" type="number" value="0" min="0" step="any"></label>
<label>rtol <input id="rtol" type="number" value="0" min="0" step="any"></label>
<label><input id="nan" type="checkbox" checked> NaN = NaN</label>
<button id="run">${t('Compare', '重新比较')}</button></div>
<small>${t('Outside tolerance', '超差条件')}   |B − A| &gt; atol + rtol × |A|   ·   ${t('Index starts at 1', '索引从 1 开始')}</small>
<section id="results" hidden><div class="summary" id="totals"></div>
<div class="summary-table"><table><thead><tr>
<th>${t('Variable', '变量')}</th><th>${t('Status', '状态')}</th><th>${t('Details', '详情')}</th><th>${t('Action', '操作')}</th>
</tr></thead><tbody id="comparisonRows"></tbody></table><button id="loadRows" hidden>${t('Load more', '显示更多')}</button></div>
<div class="row"><select id="variables" aria-label="Variables"></select></div><div id="details"></div>
<div id="view" hidden><div class="row" id="dimensions"></div>
<div class="row"><button id="maximum">${t('Go to maximum', '定位最大差异')}</button><button id="invalid">${t('Nonfinite mismatch', '定位非有限值差异')}</button>
<select id="mode" aria-label="Component"><option value="real">Re</option><option value="imag">Im</option>
<option value="magnitude">${t('Magnitude', '幅值')}</option><option value="phase">${t('Phase', '相位')}</option></select>
<select id="metric" aria-label="Difference"><option value="abs">|Δ|</option><option value="rel">|Δ| / |A|</option>
<option value="outside">${t('Outside tolerance', '超差点')}</option></select></div>
<div class="row"><label>${t('Zoom', '缩放')} <select id="zoom">${[1, 2, 4, 8, 16, 32].map((n) => `<option value="${n}">${n}×</option>`).join('')}</select></label>
<label>${t('Low', '下限')} <input type="number" step="any" id="low" placeholder="Auto"></label>
<label>${t('High', '上限')} <input type="number" step="any" id="high" placeholder="Auto"></label></div>
<small>${t(
        'Move to inspect both values. Click a zoomed image to recenter. Δ uses the original complex values.',
        '移动光标同步查看两侧原值。放大后点击图像重新居中。差异按原始复数计算。'
    )}</small></div></section>
<div role="status" id="status"></div><div id="values"></div>
<div id="plots" hidden>${['A', 'B', 'Δ'].map((n) => `<figure><figcaption>${n}</figcaption><div><canvas></canvas><span></span></div></figure>`).join('')}</div>
<script nonce="${nonce}">${script.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
}
