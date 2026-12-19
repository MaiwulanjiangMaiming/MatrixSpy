/* eslint-env browser */
import { JSDOM } from 'jsdom';
import { compareHtml, compareSample, CompareRequest } from '../commands/compareViewer';
import type { Plane } from '../webview/plane';

const policy = { atol: 0, rtol: 0, equal_nan: true };
function plane(buffer: (number | bigint)[], complex = false): Plane {
    return { buffer, complex, rows: 1, cols: 1, bytes: 8 };
}
test('comparisons retain 64-bit integer deltas and complex differences', () => {
    const a = plane([2n ** 63n]),
        b = plane([2n ** 63n + 1n]);
    expect(compareSample(a, b, 0, policy)).toMatchObject({ abs: 1, outside: true });
    expect(compareSample(plane([1, 0], true), plane([1, 10], true), 0, policy).abs).toBe(10);
    expect(compareSample(a, b, 0, { ...policy, atol: 1 }).outside).toBe(false);
});
test('nonfinite comparison policy affects each complex component independently', () => {
    const a = plane([NaN, 0], true),
        b = plane([NaN, 2], true);
    expect(compareSample(a, a, 0, policy).outside).toBe(false);
    expect(compareSample(a, b, 0, policy).abs).toBe(2);
    expect(compareSample(a, a, 0, { ...policy, equal_nan: false }).outside).toBe(true);
    expect(compareSample(plane([Infinity]), plane([-Infinity]), 0, policy).outside).toBe(true);
});
test('the actual comparison Webview links 3D coordinates and drops old frames', () => {
    const messages: CompareRequest[] = [];
    const render = jest.fn();
    const dom = new JSDOM(compareHtml(true), {
        runScripts: 'dangerously',
        beforeParse(win) {
            Reflect.set(win, 'acquireVsCodeApi', () => ({
                postMessage: (m: CompareRequest) => messages.push(structuredClone(m))
            }));
            Reflect.set(win.HTMLCanvasElement.prototype, 'getContext', () => ({
                createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
                putImageData: render
            }));
        }
    });
    try {
        const w = dom.window,
            el = (id: string) => w.document.getElementById(id)!;
        const send = (data: object) => w.dispatchEvent(new w.MessageEvent('message', { data }));
        expect(messages[0]).toMatchObject({ command: 'compare', ...policy });
        send({
            id: messages[0].id,
            command: 'summary',
            names: ['<img src=x>', 'B'],
            summary: {
                modified: ['echo'],
                unchanged: [],
                added: [],
                deleted: [],
                uncomparable: [],
                failed: [],
                diff_details: {
                    echo: {
                        mismatch_count: 1,
                        max_index: [1, 1, 1],
                        shape: [2, 2, 2],
                        dtype1: 'float32',
                        dtype2: 'float32'
                    }
                }
            }
        });
        expect(el('names').querySelector('img')).toBeNull();
        expect(el('totals').querySelectorAll('.summary-card')).toHaveLength(4);
        expect(el('totals').querySelector('.modified .count')?.textContent).toBe('1');
        expect(el('comparisonRows').querySelector('td')?.textContent).toBe('echo');
        expect(el('comparisonRows').querySelector('.badge')?.textContent).toBeTruthy();
        expect(el('loadRows').hidden).toBe(true);
        expect(messages[1]).toMatchObject({ command: 'pair', indices: [0, 0, 0] });
        el('maximum').click();
        expect(messages[2]).toMatchObject({ indices: [1, 1, 1], axes: [0, 1] });
        const payloads = [0, 5].map((d) => ({
            shape: [2, 2],
            encoding: 'float32',
            encoded_data: Buffer.from(new Float32Array([0, 0, 0, d]).buffer).toString('base64')
        }));
        send({ id: messages[1].id, command: 'pair', payloads });
        expect(render).not.toHaveBeenCalled();
        send({ id: messages[2].id, command: 'pair', payloads });
        expect(render).toHaveBeenCalledTimes(3);
        expect(el('values').textContent).toContain('(2, 2, 2)');
        expect(el('values').textContent).toContain('|Δ| = 5');
    } finally {
        dom.window.close();
    }
});
