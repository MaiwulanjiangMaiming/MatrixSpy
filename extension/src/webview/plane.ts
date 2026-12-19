/** Pure numerical operations used by the Webview. Only native values feed the
 * cursor, clipboard, data table and comparisons, independently of display gain. */
export type Sample = number | bigint;
export interface Plane {
    rows: number;
    cols: number;
    complex: boolean;
    buffer: ArrayLike<Sample>;
    bytes: number;
}

export type Mode = 'real' | 'imag' | 'magnitude' | 'phase';
export type Transform = 'none' | 'fft' | 'ifft';
export type Axes = [number, number];
export type Region = [number, number, number, number];
export type Range = [number, number];
export interface Selection {
    variableName: string;
    indices: number[];
    axes: Axes;
    transform: Transform;
    region?: Region;
}
export interface Spec extends Selection {
    stride: number;
    revision: number;
}
export interface Payload {
    encoded_data: string;
    encoding?: string;
    shape: number[];
    complex?: boolean;
}
export interface Statistics {
    count: number;
    min: number;
    max: number;
    mean: number;
    std: number;
    nan: number;
    inf: number;
}
export interface Cell {
    r: number;
    c: number;
}

/** Keep this factory self-contained. Its compiled code is sent to the nonce-protected Webview. */
export function planeTools() {
    function decode(payload: Payload): Plane {
        const [rows, cols] = payload.shape;
        if (payload.shape.length !== 2 || ![rows, cols].every((n) => Number.isSafeInteger(n) && n > 0)) {
            throw new Error('Invalid plane dimensions');
        }
        const formats = new Map<
            string,
            | typeof Float32Array
            | typeof Float64Array
            | typeof Uint8Array
            | typeof Int8Array
            | typeof Int16Array
            | typeof Uint16Array
            | typeof Int32Array
            | typeof Uint32Array
            | typeof BigInt64Array
            | typeof BigUint64Array
        >([
            ['bool', Uint8Array],
            ['uint8', Uint8Array],
            ['int8', Int8Array],
            ['uint16', Uint16Array],
            ['int16', Int16Array],
            ['uint32', Uint32Array],
            ['int32', Int32Array],
            ['int64', BigInt64Array],
            ['uint64', BigUint64Array],
            ['float32', Float32Array],
            ['float64', Float64Array]
        ]);
        const format = formats.get(payload.encoding ?? 'float32');
        if (!format) {
            throw new Error('Unsupported plane encoding: ' + payload.encoding);
        }
        const bytes = rows * cols * (payload.complex ? 2 : 1) * format.BYTES_PER_ELEMENT;
        if (bytes > 32 * 1024 * 1024 || payload.encoded_data.length !== Math.ceil(bytes / 3) * 4) {
            throw new Error('Unexpected plane size');
        }
        const raw = atob(payload.encoded_data);
        if (raw.length !== bytes) {
            throw new Error('Truncated plane');
        }
        const binary = new Uint8Array(bytes);
        for (let i = 0; i < bytes; i++) {
            binary[i] = raw.charCodeAt(i);
        }
        if (new Uint8Array(new Uint16Array([1]).buffer)[0] === 0) {
            for (let i = 0; i < bytes; i += format.BYTES_PER_ELEMENT) {
                binary.subarray(i, i + format.BYTES_PER_ELEMENT).reverse();
            }
        }
        return { rows, cols, bytes, complex: !!payload.complex, buffer: new format(binary.buffer) };
    }

    function native(v: unknown): Sample {
        if (typeof v === 'boolean') {
            return Number(v);
        }
        if (typeof v === 'number') {
            return v;
        }
        if (typeof v === 'string') {
            if (v === 'NaN') {
                return NaN;
            }
            if (v === 'Inf' || v === '+Inf') {
                return Infinity;
            }
            if (v === '-Inf') {
                return -Infinity;
            }
            if (/^[+-]?\d+$/.test(v)) {
                return BigInt(v);
            }
        }
        throw new Error('Non-numeric element');
    }

    /** Inlined arrays use MATLAB logical dimensions. Only row/column vectors
     * may have a flattened preview; keep the original axis direction. */
    function inline(data: unknown, shape: number[], spec: Spec, complex: boolean): Plane {
        const [y, x] = spec.axes;
        const [top, left, height, width] = spec.region ?? [0, 0, shape[y], shape[x]];
        const rows = Math.ceil(height / spec.stride);
        const cols = Math.ceil(width / spec.stride);
        const flat = shape.length === 2 && shape.includes(1) && Array.isArray(data) && !Array.isArray(data[0]);
        const buffer: Sample[] = [];
        const idx = spec.indices.slice();
        for (let r = 0; r < rows; r++) {
            idx[y] = top + r * spec.stride;
            for (let c = 0; c < cols; c++) {
                idx[x] = left + c * spec.stride;
                let val = data;
                for (const n of flat ? [idx[0] + idx[1]] : idx) {
                    if (!Array.isArray(val)) {
                        throw new Error('Invalid array preview');
                    }
                    val = val[n];
                }
                if (complex && val && typeof val === 'object' && 'real' in val && 'imag' in val) {
                    buffer.push(native(val.real), native(val.imag));
                } else if (complex) {
                    throw new Error('Missing complex components');
                } else {
                    buffer.push(native(val));
                }
            }
        }
        return { rows, cols, complex, buffer, bytes: buffer.length * 16 };
    }

    function channel(p: Plane, i: number, mode: Mode, log: boolean): Sample {
        const a = p.buffer[p.complex ? i * 2 : i];
        const b = p.complex ? p.buffer[i * 2 + 1] : 0;
        let v: Sample;
        if (mode === 'phase') {
            v = Math.atan2(Number(b), Number(a));
        } else if (mode === 'magnitude') {
            v = Math.hypot(Number(a), Number(b));
        } else {
            v = mode === 'imag' ? b : a;
        }
        return log ? Math.log1p(Math.abs(Number(v))) : v;
    }

    function text(v: Sample) {
        if (typeof v === 'bigint') {
            return v.toString();
        }
        if (Object.is(v, -0)) {
            return '-0';
        }
        if (Number.isNaN(v)) {
            return 'NaN';
        }
        return Number.isFinite(v) ? String(v) : v > 0 ? 'Inf' : '-Inf';
    }

    function exact(p: Plane, i: number) {
        if (!p.complex) {
            return text(p.buffer[i]);
        }
        const r = text(p.buffer[i * 2]);
        const im = text(p.buffer[i * 2 + 1]);
        return r + (im.startsWith('-') ? '' : '+') + im + 'i';
    }

    /** Display threshold syntax is intentionally strict: '=' is exact (including
     * uint64), bare decimals retain the old tolerant search, NaN is explicit. */
    function condition(expression: string) {
        let expr = expression.trim().toLowerCase().replace(/^≥/, '>=').replace(/^≤/, '<=');
        if (expr === 'negative') {
            expr = '<0';
        }
        if (expr === 'positive') {
            expr = '>0';
        }
        if (expr === 'zero') {
            expr = '=0';
        }
        const match = /^(>=|<=|==|!=|>|<|=)?\s*([+-]?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|inf)|nan)$/.exec(
            expr
        );
        if (!match) {
            return null;
        }
        const [, op, literal] = match;
        if (literal === 'nan' || literal.endsWith('inf')) {
            if (op && !['=', '==', '!='].includes(op)) {
                return null;
            }
            const special = literal === 'nan' ? NaN : literal.startsWith('-') ? -Infinity : Infinity;
            return (v: Sample) => Object.is(v, special) !== (op === '!=');
        }
        const n = Number(literal);
        if (!Number.isFinite(n)) {
            return null;
        }
        const integer = /^[+-]?\d+$/.test(literal) ? BigInt(literal) : undefined;
        return (v: Sample) => {
            if (typeof v === 'number' && !Number.isFinite(v)) {
                return false;
            }
            const value: Sample = typeof v === 'bigint' && integer !== undefined ? integer : n;
            switch (op) {
                case '>':
                    return v > value;
                case '<':
                    return v < value;
                case '>=':
                    return v >= value;
                case '<=':
                    return v <= value;
                case '!=':
                    return v < value || v > value;
                case '==':
                case '=':
                    return v <= value && v >= value;
                default:
                    return typeof v === 'bigint'
                        ? v <= value && v >= value
                        : Math.abs(v - n) <= Math.abs(n) * 1e-6 + 1e-10;
            }
        };
    }

    function stats(values: Float64Array, cols: number, a?: Cell, b?: Cell, scale = 1): Statistics {
        const r0 = a && b ? Math.min(a.r, b.r) : 0;
        const r1 = a && b ? Math.max(a.r, b.r) + 1 : values.length / cols;
        const c0 = a && b ? Math.min(a.c, b.c) : 0;
        const c1 = a && b ? Math.max(a.c, b.c) + 1 : cols;
        let count = 0,
            inf = 0,
            nan = 0,
            mean = 0,
            m2 = 0,
            min = Infinity,
            max = -Infinity;
        for (let r = r0; r < r1; r++) {
            for (let c = c0; c < c1; c++) {
                const v = values[r * cols + c];
                if (Number.isNaN(v)) {
                    nan++;
                    continue;
                }
                if (!Number.isFinite(v)) {
                    inf++;
                    continue;
                }
                count++;
                min = Math.min(min, v);
                max = Math.max(max, v);
                const scaled = v / scale;
                const d = scaled - mean;
                mean += d / count;
                m2 += d * (scaled - mean);
            }
        }
        // Retry only if the sum of squares overflows or approaches underflow.
        // Keep native extrema and the same ROI. No copy of the plane is needed.
        if (scale === 1 && count && min !== max && (!Number.isFinite(m2) || m2 < 1e-280)) {
            const peak = Math.max(Math.abs(min), Math.abs(max));
            const factor = 2 ** Math.min(1023, Math.floor(Math.log2(peak)));
            if (factor !== 1) {
                return stats(values, cols, a, b, factor);
            }
        }
        return { count, min, max, mean: mean * scale, std: Math.sqrt(Math.max(0, m2 / count)) * scale, nan, inf };
    }

    function line(a: Cell, b: Cell): Cell[] {
        const n = Math.max(Math.abs(b.r - a.r), Math.abs(b.c - a.c));
        return Array.from({ length: n + 1 }, (_, i) => ({
            r: a.r + Math.round(((b.r - a.r) * i) / (n || 1)),
            c: a.c + Math.round(((b.c - a.c) * i) / (n || 1))
        }));
    }

    function validPalette(points: unknown): points is number[][] {
        return (
            Array.isArray(points) &&
            points.length >= 2 &&
            points.length <= 1024 &&
            points.every(
                (p, i) =>
                    Array.isArray(p) &&
                    p.length === 4 &&
                    p.every(Number.isFinite) &&
                    p.slice(1).every((x) => x >= 0 && x <= 255) &&
                    (i === 0 ? p[0] === 0 : p[0] > points[i - 1][0])
            ) &&
            points[points.length - 1][0] === 1
        );
    }

    function lut(points: number[][]) {
        const colors = new Uint8ClampedArray(256 * 3);
        let j = 0;
        for (let i = 0; i < 256; i++) {
            const t = i / 255;
            while (j < points.length - 2 && t > points[j + 1][0]) {
                j++;
            }
            const a = points[j],
                b = points[j + 1],
                f = (t - a[0]) / (b[0] - a[0]);
            for (let k = 0; k < 3; k++) {
                colors[i * 3 + k] = Math.round(a[k + 1] + (b[k + 1] - a[k + 1]) * f);
            }
        }
        return colors;
    }

    function position(spec: Spec, cell: Cell) {
        const idx = spec.indices.slice();
        idx[spec.axes[0]] = cell.r * spec.stride + (spec.region?.[0] ?? 0);
        idx[spec.axes[1]] = cell.c * spec.stride + (spec.region?.[1] ?? 0);
        return idx;
    }

    function stride(rows: number, cols: number) {
        // Limit both bitmap sides and the number of complex float64 samples.
        let step = Math.max(
            1,
            Math.ceil(Math.max(rows, cols) / 8192),
            Math.ceil(Math.sqrt((rows * cols) / 1048576))
        );
        while (Math.ceil(rows / step) * Math.ceil(cols / step) > 1048576) {
            step++;
        }
        return step;
    }

    return { decode, inline, exact, text, channel, stats, condition, line, validPalette, lut, position, stride };
}

/** Standalone, also embedded in the color worker. */
export function paint(values: Float64Array, colors: Uint8ClampedArray, range: Range) {
    const pixels = new Uint8ClampedArray(values.length * 4);
    const span = range[1] - range[0] || 1;
    for (let i = 0; i < values.length; i++) {
        const v = values[i],
            j = 4 * i;
        if (!Number.isFinite(v)) {
            pixels[j] = Number.isNaN(v) ? 180 : 60;
            pixels[j + 1] = 60;
            pixels[j + 2] = Number.isNaN(v) ? 60 : 180;
        } else {
            const idx = 3 * Math.round(Math.max(0, Math.min(1, (v - range[0]) / span)) * 255);
            pixels[j] = colors[idx];
            pixels[j + 1] = colors[idx + 1];
            pixels[j + 2] = colors[idx + 2];
        }
        pixels[j + 3] = 255;
    }
    return pixels;
}
