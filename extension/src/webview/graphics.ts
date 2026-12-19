/// <reference lib="dom" />
/* eslint-env browser */
import type { Cell, Range, paint, planeTools } from './plane';

/** Render a single color frame. No worker holds a document or mutable UI state. */
export function graphics(
    tools: ReturnType<typeof planeTools>,
    rasterize: typeof paint,
    inspect: (point: Cell, pin: boolean) => void,
    measure: (a: Cell, b: Cell, line: boolean) => void,
    menu: (event: MouseEvent, point: Cell) => void
) {
    const el = (id: string) => document.getElementById(id)!;
    const canvas = (id: string) => el(id) as HTMLCanvasElement;
    const image = canvas('imageCanvas'),
        overlay = canvas('overlay'),
        bar = canvas('colorbar');
    const viewer = el('viewer'),
        box = el('bitmap'),
        plane = el('plane');
    const fmt = (v: number) => (Number.isFinite(v) ? Number(v.toPrecision(6)).toString() : '—');
    const accent = () => getComputedStyle(el('type')).color || '#84bedf';
    let rotation = 0,
        xSign = 1,
        ySign = 1,
        scale = 0;
    let tool = '',
        start: Cell | undefined,
        end: Cell | undefined;
    let dragging = false,
        hits: Cell[] = [];
    let frame = 0,
        worker: Worker | undefined;
    let current: { values: Float64Array; colors: Uint8ClampedArray; range: Range } | undefined;
    let workerBusy = false;
    const rotated = () => rotation === 90 || rotation === 270;

    function fit() {
        const w = image.width,
            h = image.height;
        const fitW = Math.max(1, viewer.clientWidth - 2);
        const fitH = Math.max(200, Math.min(window.innerHeight * 0.56, fitW * 1.25));
        const ratio = scale || Math.min(fitW / (rotated() ? h : w), fitH / (rotated() ? w : h));
        const width = Math.max(1, Math.round(w * ratio));
        const height = Math.max(1, Math.round(h * ratio));
        const dw = rotated() ? height : width,
            dh = rotated() ? width : height;
        box.style.width = dw + 'px';
        box.style.height = dh + 'px';
        plane.style.width = width + 'px';
        plane.style.height = height + 'px';
        plane.style.left = (dw - width) / 2 + 'px';
        plane.style.top = (dh - height) / 2 + 'px';
        plane.style.transform = 'rotate(' + rotation + 'deg) scale(' + xSign + ',' + ySign + ')';
        el('canvasZoomReset').textContent = Math.round(ratio * 100) + '%';
        return ratio;
    }

    function zoom(factor: number) {
        if (factor === 0) {
            scale = 0;
        } else if (factor === 1) {
            scale = 1;
        } else {
            scale = Math.max(1 / 128, Math.min(256, fit() * factor));
        }
        fit();
        viewer.scrollLeft = (viewer.scrollWidth - viewer.clientWidth) / 2;
        viewer.scrollTop = (viewer.scrollHeight - viewer.clientHeight) / 2;
    }
    el('canvasZoomIn').onclick = () => zoom(1.5);
    el('canvasZoomOut').onclick = () => zoom(1 / 1.5);
    el('canvasZoomReset').onclick = () => zoom(0);
    el('actual').onclick = () => zoom(1);
    el('rotateLeft').onclick = () => {
        rotation = (rotation + 270) % 360;
        fit();
    };
    el('rotateRight').onclick = () => {
        rotation = (rotation + 90) % 360;
        fit();
    };
    el('flipH').onclick = () => {
        if (rotated()) {
            ySign *= -1;
        } else {
            xSign *= -1;
        }
        fit();
    };
    el('flipV').onclick = () => {
        if (rotated()) {
            xSign *= -1;
        } else {
            ySign *= -1;
        }
        fit();
    };
    if (typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(() => {
            if (!scale && !viewer.hidden) {
                fit();
            }
        }).observe(viewer);
    }

    function screenPoint(event: MouseEvent): Cell {
        const rect = image.getBoundingClientRect();
        const x = (event.clientX - rect.left) / (rect.width || 1) - 0.5;
        const y = (event.clientY - rect.top) / (rect.height || 1) - 0.5;
        const [u, v] =
            rotation === 90 ? [y, -x] : rotation === 180 ? [-x, -y] : rotation === 270 ? [-y, x] : [x, y];
        const index = (n: number, size: number) => Math.min(size - 1, Math.max(0, Math.floor((n + 0.5) * size)));
        return { r: index(v * ySign, image.height), c: index(u * xSign, image.width) };
    }

    function mark() {
        const ctx = overlay.getContext('2d');
        if (!ctx) {
            return;
        }
        ctx.clearRect(0, 0, image.width, image.height);
        ctx.fillStyle = '#fa6';
        for (const p of hits) {
            ctx.fillRect(p.c, p.r, 1, 1);
        }
        if (!start || !end || !tool) {
            return;
        }
        ctx.strokeStyle = '#43ffe1';
        ctx.lineWidth = Math.max(0.1, (image.width / Math.max(1, plane.clientWidth)) * 2);
        if (tool === 'line') {
            ctx.beginPath();
            ctx.moveTo(start.c + 0.5, start.r + 0.5);
            ctx.lineTo(end.c + 0.5, end.r + 0.5);
            ctx.stroke();
        } else {
            ctx.strokeRect(
                Math.min(start.c, end.c),
                Math.min(start.r, end.r),
                Math.abs(start.c - end.c) + 1,
                Math.abs(start.r - end.r) + 1
            );
        }
    }
    function setTool(value: string) {
        tool = value;
        start = end = undefined;
        dragging = false;
        el('roiBtn').setAttribute('aria-pressed', String(tool === 'roi'));
        el('lineBtn').setAttribute('aria-pressed', String(tool === 'line'));
        el('measurement').hidden = true;
        mark();
    }
    el('roiBtn').onclick = () => setTool(tool === 'roi' ? '' : 'roi');
    el('lineBtn').onclick = () => setTool(tool === 'line' ? '' : 'line');
    image.onpointerdown = (event) => {
        if (event.button !== 0) {
            return;
        }
        event.preventDefault();
        const point = screenPoint(event);
        inspect(point, true);
        if (tool) {
            start = end = point;
            dragging = true;
            image.setPointerCapture?.(event.pointerId);
            mark();
        }
    };
    image.onpointermove = (event) => {
        const point = screenPoint(event);
        if (dragging) {
            end = point;
            mark();
        }
        inspect(point, false);
    };
    image.onpointerup = (event) => {
        if (dragging && start) {
            dragging = false;
            end = screenPoint(event);
            mark();
            measure(start, end, tool === 'line');
        }
    };
    image.onpointercancel = () => setTool(tool);
    image.oncontextmenu = (event) => {
        event.preventDefault();
        menu(event, screenPoint(event));
    };

    function draw(pixels: Uint8ClampedArray) {
        const ctx = image.getContext('2d');
        if (!ctx) {
            return;
        }
        const data = ctx.createImageData(image.width, image.height);
        data.data.set(pixels);
        ctx.putImageData(data, 0, 0);
        plane.style.visibility = 'visible';
    }
    function queue() {
        if (!current || workerBusy) {
            return;
        }
        const { values, colors, range } = current;
        if (values.length >= 250000 && typeof Worker !== 'undefined') {
            try {
                if (!worker) {
                    const src =
                        'const paint = ' +
                        rasterize.toString() +
                        ';onmessage = ({data}) => { const px = paint(data.values,data.colors,data.range); postMessage({px,id:data.id},[px.buffer]); };';
                    const url = URL.createObjectURL(new Blob([src], { type: 'application/javascript' }));
                    try {
                        worker = new Worker(url);
                    } finally {
                        URL.revokeObjectURL(url);
                    }
                    worker.onmessage = (e) => {
                        workerBusy = false;
                        if (e.data.id === frame) {
                            draw(e.data.px);
                        } else {
                            queue();
                        }
                    };
                    worker.onerror = () => {
                        worker?.terminate();
                        worker = undefined;
                        workerBusy = false;
                        if (current) {
                            draw(rasterize(current.values, current.colors, current.range));
                        }
                    };
                }
                worker.postMessage({ id: frame, values, colors, range });
                workerBusy = true;
                return;
            } catch {
                /* Worker unavailable in this host. Paint synchronously. */
            }
        }
        draw(rasterize(values, colors, range));
    }

    function render(values: Float64Array, rows: number, cols: number, palette: number[][], range: Range) {
        const colors = tools.lut(palette);
        if (image.width !== cols || image.height !== rows) {
            image.width = overlay.width = cols;
            image.height = overlay.height = rows;
        }
        frame++;
        current = { values, colors, range };
        plane.style.visibility = 'hidden';
        fit();
        mark();
        queue();
        const ctx = bar.getContext('2d');
        if (ctx) {
            for (let i = 0; i < 256; i++) {
                ctx.fillStyle = 'rgb(' + colors.subarray(i * 3, i * 3 + 3).join(',') + ')';
                ctx.fillRect(0, 255 - i, 1, 1);
            }
        }
        el('low').textContent = fmt(range[0]);
        el('mid').textContent = fmt(range[0] / 2 + range[1] / 2);
        el('high').textContent = fmt(range[1]);
    }

    function clear(reset = false) {
        ++frame;
        current = undefined;
        hits = [];
        setTool(reset ? '' : tool);
        if (reset) {
            rotation = scale = 0;
            xSign = ySign = 1;
        }
    }

    function histogram(
        id: string,
        label: string,
        values: Float64Array,
        low: number,
        high: number,
        n: number,
        log: boolean
    ) {
        const chart = canvas(id),
            ctx = chart.getContext('2d');
        if (!ctx) {
            return;
        }
        ctx.clearRect(0, 0, chart.width, chart.height);
        el(label).textContent = '';
        if (!Number.isFinite(low)) {
            return;
        }
        const bins = new Uint32Array(n),
            step = (high - low || 1) / n;
        for (const v of values) {
            if (Number.isFinite(v)) {
                bins[Math.min(n - 1, Math.floor((v - low) / step))]++;
            }
        }
        const count = (v: number) => (log ? Math.log1p(v) : v);
        const peak = count(Math.max(...bins)) || 1;
        const bw = chart.width / n;
        ctx.fillStyle = accent();
        for (let i = 0; i < n; i++) {
            const h = (count(bins[i]) / peak) * (chart.height - 3);
            ctx.fillRect(i * bw, chart.height - h, bw - 1, h);
        }
        chart.onmousemove = (event) => {
            const i = Math.max(0, Math.min(n - 1, Math.floor((n * event.offsetX) / (chart.clientWidth || 1))));
            el(label).textContent =
                '[' +
                fmt(low + step * i) +
                ', ' +
                fmt(low + step * (i + 1)) +
                (i === n - 1 ? ']  ' : ')  ') +
                '× ' +
                bins[i].toLocaleString();
        };
    }

    function profile(target: HTMLElement, values: Float64Array, point: (i: number) => Cell) {
        const graph = document.createElement('canvas');
        graph.width = 1000;
        graph.height = 320;
        graph.className = 'profile';
        target.appendChild(graph);
        const ctx = graph.getContext('2d');
        if (!ctx) {
            return;
        }
        const s = tools.stats(values, values.length);
        if (!s.count) {
            return;
        }
        const x = (i: number) => 114 + (i / (values.length - 1 || 1)) * 864;
        const y = (v: number) => (s.max === s.min ? 156 : 284 - ((v - s.min) / (s.max - s.min)) * 262);
        ctx.fillStyle = ctx.strokeStyle = accent();
        ctx.font = '16px monospace';
        for (let j = 0; j <= 4; j++) {
            const v = s.min + ((s.max - s.min) * j) / 4;
            ctx.globalAlpha = 0.18;
            ctx.fillRect(108, y(v), 872, 1);
            ctx.globalAlpha = 1;
            ctx.fillText(fmt(v), 6, y(v) + 5, 99);
            if (s.min === s.max) {
                break;
            }
        }
        ctx.fillText('1', 110, 308);
        ctx.fillText(String(values.length), 916, 308);
        ctx.lineWidth = 2;
        ctx.beginPath();
        let connect = false;
        for (let i = 0; i < values.length; i++) {
            const value = values[i];
            if (!Number.isFinite(value)) {
                connect = false;
                continue;
            }
            if (connect) {
                ctx.lineTo(x(i), y(value));
            } else {
                ctx.moveTo(x(i), y(value));
                ctx.fillRect(x(i) - 1, y(value) - 1, 2, 2);
            }
            connect = true;
        }
        ctx.stroke();
        const pick = (e: MouseEvent) =>
            point(
                Math.min(
                    values.length - 1,
                    Math.max(
                        0,
                        Math.round(
                            (((e.offsetX * graph.width) / graph.clientWidth - 114) / 864) * (values.length - 1)
                        )
                    )
                )
            );
        graph.onmousemove = (e) => inspect(pick(e), false);
        graph.onclick = (e) => inspect(pick(e), true);
        graph.oncontextmenu = (e) => {
            e.preventDefault();
            menu(e, pick(e));
        };
    }

    window.addEventListener('unload', () => worker?.terminate());
    return {
        render,
        clear,
        zoom,
        histogram,
        setTool,
        profile,
        highlight(points: Cell[]) {
            hits = points;
            mark();
        }
    };
}
