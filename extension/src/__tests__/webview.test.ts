/* eslint-env browser */
import { JSDOM, VirtualConsole } from 'jsdom';
import { getHtml } from '../webview/html';
import { paint, planeTools } from '../webview/plane';
import { palettes } from '../webview/colorMaps';
import type { WebviewToExtension } from '../types/messages';

type Request = Extract<WebviewToExtension, { command: 'loadSlice' }>;
const tools = planeTools();

const active: JSDOM[] = [];
function page(restored?: unknown, width = 1040) {
    const output: WebviewToExtension[] = [];
    const errors: string[] = [];
    const virtualConsole = new VirtualConsole();
    virtualConsole.on('jsdomError', (err) => errors.push(String(err)));
    let state = restored;
    const dom = new JSDOM(getHtml('2.0.0'), {
        runScripts: 'dangerously',
        virtualConsole,
        beforeParse(win) {
            Object.defineProperty(win, 'innerWidth', { value: width });
            Reflect.set(win, 'acquireVsCodeApi', () => ({
                getState: () => state,
                setState: (s: unknown) => {
                    state = structuredClone(s);
                },
                postMessage: (m: WebviewToExtension) => output.push(structuredClone(m))
            }));
            Reflect.set(win.HTMLCanvasElement.prototype, 'getContext', () => ({
                createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
                putImageData() {},
                clearRect() {},
                fillRect() {},
                strokeRect() {},
                fillText() {},
                beginPath() {},
                moveTo() {},
                lineTo() {},
                stroke() {}
            }));
        }
    });
    active.push(dom);
    const w = dom.window,
        doc = w.document;
    const byId = (id: string) => doc.getElementById(id)!;
    const send = (data: object) => w.dispatchEvent(new w.MessageEvent('message', { data }));
    const open = (data: object, revision = 1) =>
        send({
            command: 'fileLoaded',
            revision,
            data: { data, file_path: '/sample.mat', success: true },
            customColormaps: {}
        });
    const select = (variableName: string) => send({ command: 'showVariable', variableName });
    const load = (data: object, revision = 1) => {
        open(data, revision);
        if (!byId('welcome').hidden) {
            select(Object.keys(data)[0]);
        }
    };
    const change = (id: string, value: string) => {
        (byId(id) as HTMLInputElement).value = value;
        byId(id).dispatchEvent(new w.Event('change'));
    };
    const requests = () => output.filter((m): m is Request => m.command === 'loadSlice');
    const reply = (request: Request, samples: number[], shape = [2, 2]) =>
        send({
            ...request,
            command: 'sliceLoaded',
            success: true,
            data: {
                _type: 'slice',
                shape,
                encoding: 'float64',
                encoded_data: Buffer.from(Float64Array.from(samples).buffer).toString('base64')
            }
        });
    expect(output).toEqual([{ command: 'ready' }]);
    return { send, open, load, select, byId, change, requests, reply, doc, output, errors, w, state: () => state };
}
afterEach(() => {
    for (const { window } of active.splice(0)) {
        window.dispatchEvent(new window.Event('unload'));
        window.close();
    }
});

const array = (shape: number[], data: unknown = null, dtype = 'float64') => ({
    _type: 'ndarray',
    shape,
    dtype,
    data
});
const lazy = array([2, 2, 3]);

describe('Actual Webview script and DOM', () => {
    test('classic landing waits for selection, keeps the icons and settings, and scopes the cards to the plane', () => {
        const p = page();
        p.open({ A: array([2, 2], [[1, 2], [3, 4]]), D: { _type: 'struct', x: 5 } });
        expect(p.byId('welcome').hidden).toBe(false);
        expect(p.byId('preview').hidden).toBe(true);
        expect(p.requests()).toHaveLength(0);
        expect(p.byId('count').textContent).toBe('2');
        expect(p.doc.querySelector('.sidebar-tree-icon')?.textContent).toBe('📊');
        p.doc.querySelector<HTMLButtonElement>('[data-path="A"] .leaf')!.click();
        expect(p.byId('welcome').hidden).toBe(true);
        expect(p.doc.querySelector('.preview-title')?.textContent).toBe('A');
        expect(Array.from(p.doc.querySelectorAll('.stat-value'), x => x.textContent)).toEqual([
            '1.0000', '4.0000', '2.5000', '1.1180', '1.1500', '1.7500', '2.5000', '3.2500', '3.8500'
        ]);
        expect(p.byId('advanced').hidden).toBe(true);
        p.byId('more').click();
        p.byId('axesBtn').click();
        expect(p.byId('dimensions').hidden).toBe(false);
        p.byId('themeLight').click();
        expect(p.doc.body.classList.contains('theme-light')).toBe(true);
        const reopened = page(p.state());
        reopened.open({ A: array([2, 2], [[1, 2], [3, 4]]) });
        expect(reopened.byId('themeLight').getAttribute('aria-pressed')).toBe('true');
        expect(reopened.byId('name').textContent).toBe('A');
        expect(p.errors).toEqual([]);
    });
    test('nonfinite plane values do not pollute classic percentiles or survive a failed request', () => {
        const p = page();
        p.load({ A: lazy });
        p.reply(p.requests()[0], [1, Infinity, NaN, 9]);
        expect(p.byId('counts').textContent).toContain('NaN: 1');
        expect(p.byId('counts').textContent).toContain('Inf: 1');
        expect(p.byId('percentiles').textContent).toContain('P505.0000');
        p.change('sliceValue2', '3');
        expect(p.byId('summary').getAttribute('aria-busy')).toBe('true');
        p.send({ ...p.requests().at(-1), command: 'sliceLoaded', success: false, error: 'No data' });
        expect(p.byId('summary').hidden).toBe(true);
        expect(p.errors).toEqual([]);
    });
    test('classic vector grid pages without rounding the data or changing MATLAB orientation', () => {
        const p = page();
        const series = Array.from({ length: 51 }, (_, i) => i + 1 / 3);
        p.load({ series: { ...array([51], series), original_shape: [51, 1] } });
        expect(p.doc.querySelectorAll('.vector-item')).toHaveLength(50);
        expect(p.doc.querySelector('.vector-item')?.getAttribute('title')).toContain('series(1, 1) = 0.3333333333333333');
        p.doc.querySelector<HTMLButtonElement>('#vector .load-more-btn')!.click();
        expect(p.doc.querySelectorAll('.vector-item')).toHaveLength(51);
        p.byId('imageTab').click();
        expect(p.byId('chart').hidden).toBe(false);
        p.byId('gridTab').click();
        expect(p.byId('vector').hidden).toBe(false);
        p.byId('tableTab').click();
        expect(p.doc.querySelector('tbody td')?.textContent).toBe('0.3333333333333333');
        expect(p.errors).toEqual([]);
    });
    test('retry after a file load failure restarts the ready handshake', () => {
        const p = page();
        p.send({ command: 'error', retryable: true, error: 'Python unavailable' });
        expect(p.byId('statusText').textContent).toContain('Python unavailable');
        expect(p.byId('retryFile').hidden).toBe(false);
        p.byId('retryFile').click();
        expect(p.output).toEqual([{ command: 'ready' }, { command: 'ready' }]);
        p.load({
            recovered: array(
                [2, 2],
                [
                    [1, 2],
                    [3, 4]
                ]
            )
        });
        expect(p.byId('notice').hidden).toBe(true);
        expect(p.byId('cursor').textContent).toContain('recovered(1, 1) = 1');
        expect(p.errors).toEqual([]);
    });
    test('late A data does not become B and tables follow the selected frame', () => {
        const p = page();
        p.load({ A: lazy, B: lazy });
        p.select('B');
        const [a, b] = p.requests();
        expect([a.variableName, b.variableName]).toEqual(['A', 'B']);
        p.reply(a, [100, 100, 100, 100]);
        expect(p.byId('frame').hidden).toBe(true);
        p.reply(b, [200, 200, 200, 200]);
        expect(p.byId('cursor').textContent).toContain('B(1, 1, 1) = 200');
        p.byId('tableTab').click();
        const first = () => p.doc.querySelector('tbody td')?.textContent;
        expect(first()).toBe('200');
        const prefetch = p.requests()[2];
        expect(prefetch.indices).toEqual([0, 0, 1]);
        p.reply(prefetch, [201, 201, 201, 201]);
        expect(first()).toBe('200');
        p.change('sliceValue2', '2');
        expect(first()).toBe('201');
        p.change('sliceValue2', '3');
        p.reply(p.requests()[3], [202, 202, 202, 202]);
        expect(first()).toBe('202');
        p.select('A');
        expect(first()).toBe('100');
        expect(p.errors).toEqual([]);
    });
    test('failure clears in-flight key, retry works, stale revision drops', () => {
        const p = page();
        p.load({ img: array([2, 2]) });
        const first = p.requests()[0];
        expect(first.precision).toBe('native');
        p.send({ ...first, command: 'sliceLoaded', success: false, error: 'read failed' });
        expect(p.byId('frameHint').textContent).toBe('read failed');
        p.byId('retry').click();
        const second = p.requests()[1];
        expect(second.requestId).not.toBe(first.requestId);
        p.load({ img: array([2, 2]) }, 2);
        p.reply(second, [1, 2, 3, 4]);
        expect(p.byId('frame').hidden).toBe(true);
        p.reply(p.requests()[2], [5, 6, 7, 8]);
        expect(p.byId('cursor').textContent).toContain('= 5');
        p.load({ other: lazy }, 1);
        expect(p.byId('name').textContent).toBe('img');
        expect(p.errors).toEqual([]);
    });
    test('multiple fixed coordinates, swapped axes, restore, transform and export', () => {
        const p = page();
        const data = { t: array([2, 3, 4, 5]) };
        p.load(data);
        p.change('rowAxis', '3');
        p.change('sliceValue0', '2');
        p.change('sliceValue2', '3');
        p.change('transform', 'ifft');
        p.reply(p.requests()[0], Array(6).fill(0), [2, 3]);
        const latest = p.requests().at(-1)!;
        expect(latest).toMatchObject({ transform: 'ifft', axes: [3, 1], indices: [1, 0, 2, 0] });
        p.send({
            ...latest,
            command: 'sliceLoaded',
            success: true,
            data: {
                _type: 'slice',
                complex: true,
                shape: [5, 3],
                encoding: 'float32',
                encoded_data: Buffer.from(new Float32Array(30).fill(1).buffer).toString('base64')
            }
        });
        p.doc.querySelector<HTMLButtonElement>('#mode button[value=imag]')!.click();
        p.byId('log').click();
        p.byId('exportBtn').click();
        expect(p.output.at(-1)).toMatchObject({
            command: 'exportData',
            revision: 1,
            view: { mode: 'imag', logMode: true, axes: [3, 1], indices: [1, 0, 2, 0], transform: 'ifft' }
        });
        const next = page(p.state());
        next.load(data);
        expect(next.requests()[0]).toMatchObject({ transform: 'ifft', axes: [3, 1], indices: [1, 0, 2, 0] });
        expect(next.errors).toEqual([]);
    });
    test('rapid navigation coalesces to the latest frame and malformed planes never enter the cache', () => {
        const p = page();
        p.load({ series: array([2, 2, 40]) });
        for (let i = 2; i <= 40; i++) {
            p.change('sliceValue2', String(i));
        }
        expect(p.requests()).toHaveLength(3);
        p.reply(p.requests()[1], [1, 1, 1, 1]);
        const last = p.requests()[3];
        expect(last.indices).toEqual([0, 0, 39]);
        p.reply(last, [4, 4, 4, 4], [1, 4]);
        expect(p.byId('frameHint').textContent).toMatch(/dimensions/);
        p.byId('retry').click();
        p.reply(p.requests()[4], [2, 2, 2, 2]);
        expect(p.byId('cursor').textContent).toContain('series(1, 1, 40) = 2');
        expect(p.errors).toEqual([]);
    });
    test('tree resolves nested cells and escaped values, handles null and narrow layout', () => {
        const p = page(undefined, 520);
        const text = '<img src=x onerror=alert(1)>';
        p.load({
            D: { _type: 'struct', sub: { _type: 'cell', data: [0, { _type: 'struct', leaf: text }] }, nil: null }
        });
        p.select('D.sub.{2}.leaf');
        expect(p.byId('name').textContent).toBe('leaf');
        expect(p.byId('details').textContent).toContain(text);
        expect(p.doc.querySelector('img')).toBeNull();
        expect(p.byId('sidebar').hidden).toBe(true);
        p.select('D.nil');
        expect(p.byId('details').textContent).toBe('null');
        p.select('D.nonexistent');
        expect(p.byId('name').textContent).toBe('nil');
        expect(p.errors).toEqual([]);
    });
    test('oversized 2D overview and unstrided native tile query', () => {
        const p = page();
        p.load({ D: array([2000, 2000]) });
        expect(p.requests()[0].stride).toBe(2);
        p.change('goRow', '1800');
        p.change('goCol', '30');
        p.byId('inspect').click();
        expect(p.requests()[1]).toMatchObject({ region: [1488, 0, 512, 512], stride: 1 });
        p.byId('overview').click();
        expect(p.byId('overview').hidden).toBe(true);
        expect(p.errors).toEqual([]);
    });
    test('row, column and 1D values keep their original shape and exact values', () => {
        const p = page();
        p.load({
            row: array([3], [1, 2, 3]),
            col: { ...array([3], [1, 2, 3]), original_shape: [3, 1] },
            large: array([3])
        });
        p.byId('tableTab').click();
        expect(p.doc.querySelectorAll('tbody tr')).toHaveLength(1);
        p.select('col');
        expect(p.doc.querySelectorAll('tbody tr')).toHaveLength(3);
        p.select('large');
        expect(p.requests()[0]).toMatchObject({ axes: [0, 1], indices: [0, 0] });
        p.reply(p.requests()[0], [16777217, 0, Infinity], [1, 3]);
        expect(p.doc.querySelector('tbody td')?.textContent).toBe('16777217');
        expect(p.errors).toEqual([]);
    });
    test('scans original variable with statistics scope and ignores stale results', () => {
        const p = page();
        p.load({
            A: array(
                [2, 2],
                [
                    [1, 2],
                    [3, 4]
                ]
            ),
            B: lazy
        });
        p.byId('wholeBtn').click();
        const scan = p.output.at(-1)!;
        expect(scan.command).toBe('loadStats');
        const answer = {
            ...scan,
            command: 'statsLoaded',
            success: true,
            statistics: {
                min: 0,
                max: '9007199254740993',
                sample_size: 100,
                population_size: 200,
                counts_exact: true,
                sampling: 'tiles'
            }
        };
        p.send(answer);
        expect(p.byId('wholeStats').textContent).toContain('100/200');
        expect(p.byId('wholeStats').textContent).toContain('9007199254740993');
        p.select('B');
        p.send(answer);
        expect(p.byId('wholeStats').textContent).toBe('');
        expect(p.errors).toEqual([]);
    });
    test('nonce only, no inline handlers or styles and no unescaped script terminators', () => {
        const source = getHtml('2.0.0</script><script>bad()</script>');
        expect(source.match(/<script\b/g)).toHaveLength(1);
        expect(source).not.toMatch(/\s(?:onclick|style)=/);
        expect(source).toMatch(/script-src 'nonce-[^']+'/);
        expect(source).not.toContain('unsafe-inline');
    });
});

describe('Numerical displays', () => {
    test('four complex components with native precision and log magnitude', () => {
        const p = tools.decode({
            shape: [1, 1],
            complex: true,
            encoding: 'float64',
            encoded_data: Buffer.from(new Float64Array([3, -4]).buffer).toString('base64')
        });
        expect(tools.channel(p, 0, 'real', false)).toBe(3);
        expect(tools.channel(p, 0, 'imag', false)).toBe(-4);
        expect(tools.channel(p, 0, 'magnitude', false)).toBe(5);
        expect(tools.channel(p, 0, 'phase', false)).toBeCloseTo(Math.atan2(-4, 3));
        expect(tools.channel(p, 0, 'magnitude', true)).toBeCloseTo(Math.log(6));
        expect(tools.exact(p, 0)).toBe('3-4i');
    });
    test('uint64 uses BigInt all the way to the cursor and search', () => {
        const value = 9007199254740993n;
        const p = tools.decode({
            shape: [1, 1],
            encoding: 'uint64',
            encoded_data: Buffer.from(new BigUint64Array([value]).buffer).toString('base64')
        });
        expect(tools.exact(p, 0)).toBe(value.toString());
        expect(tools.condition('==9007199254740993')!(p.buffer[0])).toBe(true);
        expect(tools.condition('==9007199254740992')!(p.buffer[0])).toBe(false);
    });
    test('strict condition parsing and non-finite values', () => {
        expect(tools.condition('>=1')!(1)).toBe(true);
        expect(tools.condition('<=-1e2')!(-100)).toBe(true);
        expect(tools.condition('== NaN')!(NaN)).toBe(true);
        expect(tools.condition('!= -Inf')!(-Infinity)).toBe(false);
        expect(tools.condition('123xxx')).toBeNull();
        expect(tools.condition('')).toBeNull();
    });
    test('classic cards keep a finite standard deviation across 200 orders of magnitude', () => {
        const p = page();
        p.load({ very_large: array([3], [1e100, 1e200, 1e300]) });
        const card = p.doc.querySelector<HTMLElement>('#stats .stat-item:last-child .stat-value')!;
        expect(card.textContent).toBe('4.7140e+299');
        expect(Number(card.title) / 1e300).toBeCloseTo(Math.SQRT2 / 3, 14);
        expect(p.errors).toEqual([]);
    });
    test.each([1e300, 1e-300, Number.MAX_VALUE])('rescaled ROI statistics at %s', peak => {
        const values = Float64Array.of(42, -peak, 0, 42, peak, Infinity);
        const stats = tools.stats(values, 3, { r: 0, c: 1 }, { r: 1, c: 2 });
        expect(stats.std / peak).toBeCloseTo(Math.sqrt(2 / 3), 14);
        expect(stats).toMatchObject({ min: -peak, max: peak, count: 3, inf: 1, mean: 0 });
    });
    test('ROI counts finite samples and line profiles preserve endpoints', () => {
        const v = new Float64Array([1, 2, 99, NaN, Infinity, 90]);
        expect(tools.stats(v, 3, { r: 1, c: 1 }, { r: 0, c: 0 })).toEqual({
            min: 1,
            max: 2,
            mean: 1.5,
            std: 0.5,
            nan: 1,
            inf: 1,
            count: 2
        });
        expect(tools.line({ r: 2, c: 0 }, { r: 0, c: 2 })).toEqual([
            { r: 2, c: 0 },
            { r: 1, c: 1 },
            { r: 0, c: 2 }
        ]);
    });
    test('image rendering validates palettes, dimensions and colors NaN, Inf distinctly', () => {
        expect(tools.validPalette([])).toBe(false);
        expect(Object.values(palettes).every(tools.validPalette)).toBe(true);
        const pixels = paint(new Float64Array([0, 1, NaN, Infinity]), tools.lut(palettes.grayscale), [0, 1]);
        expect(Array.from(pixels)).toEqual([0, 0, 0, 255, 255, 255, 255, 255, 180, 60, 60, 255, 60, 60, 180, 255]);
        expect(() => tools.decode({ shape: [1, 2], encoded_data: 'abc' })).toThrow(/size/);
    });
});
