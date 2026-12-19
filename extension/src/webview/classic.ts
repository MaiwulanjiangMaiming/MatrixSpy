/// <reference lib="dom" />
/* eslint-env browser */
import type { MatVariable } from '../types';
import type { Statistics } from './plane';

/** Presentation only. Never feed a formatted value back into a plot, table, export or save. */
export function classicView() {
    const el = (id: string) => document.getElementById(id)!;
    function metadata(item: MatVariable, raw: unknown, shape: number[]) {
        const bytes = typeof item.memory_mb === 'number' ? Math.round(item.memory_mb * 1e6) : 0;
        const size = !bytes ? '' : bytes < 1024 ? bytes + ' B'
            : bytes < 1024 * 1024 ? (bytes / 1024).toFixed(1) + ' KB' : (bytes / (1024 * 1024)).toFixed(1) + ' MB';
        const label = typeof raw === 'number' ? 'Scalar'
            : typeof raw === 'string' && !item.dtype ? 'String'
            : item._type === 'ndarray' ? [shape.join(' × '), item.dtype].filter(Boolean).join(' · ')
            : el('type').textContent;
        el('type').textContent = label;
        el('size').textContent = size;
    }
    function metric(key: string, value: number) {
        const card = document.createElement('div');
        const title = document.createElement('div');
        const text = document.createElement('div');
        card.className = 'stat-item';
        title.className = 'stat-label';
        title.textContent = key;
        text.className = 'stat-value';
        const compact = value !== 0 && (Math.abs(value) < 0.0001 || Math.abs(value) >= 1e6);
        text.textContent = Number.isFinite(value) ? (compact ? value.toExponential(4) : value.toFixed(4)) : '—';
        text.classList.toggle('long', text.textContent.length > 10);
        text.title = Number.isFinite(value) ? String(value) : '—';
        card.append(title, text);
        return card;
    }
    function statistics(samples: Float64Array, stats: Statistics, memory?: number) {
        const { count, min, max, mean, std, nan, inf } = stats;
        el('stats').replaceChildren(metric('Min', min), metric('Max', max),
            metric('Mean', count ? mean : NaN), metric('Std', std));
        const extra = el('counts');
        extra.replaceChildren();
        const note = (s: string) => {
            const span = document.createElement('span');
            span.textContent = s;
            extra.append(span);
        };
        if (nan) { note('NaN: ' + nan); }
        if (inf) { note('Inf: ' + inf); }
        // Cap sorting and scratch space during playback. Use only finite values of
        // this displayed plane, including its complex component and any transform.
        const limit = Math.min(65536, count);
        const sample = new Float64Array(limit);
        let zeros = 0, seen = 0, taken = 0;
        for (const n of samples) {
            if (n === 0) { zeros++; }
            if (!Number.isFinite(n)) { continue; }
            if (taken < limit && seen === Math.floor(((taken + 0.5) * count) / limit)) {
                sample[taken++] = n;
            }
            seen++;
        }
        note('Sparsity: ' + (100 * zeros / samples.length).toFixed(1) + '%');
        if (typeof memory === 'number') { note('Memory: ' + memory.toFixed(2) + ' MB'); }
        if (limit < count) { note('Estimated percentiles · ' + limit + '/' + count); }
        sample.sort();
        const cards = el('percentiles');
        cards.replaceChildren();
        if (limit) {
            for (const p of [5, 25, 50, 75, 95]) {
                const index = (limit - 1) * p / 100;
                const fraction = index - Math.floor(index);
                const a = sample[Math.floor(index)], b = sample[Math.ceil(index)];
                cards.append(metric('P' + p, a === b ? a : (1 - fraction) * a + fraction * b));
            }
        }
    }
    function windowLabels() {
        for (const id of ['windowLevel', 'windowWidth']) {
            const slider = el(id) as HTMLInputElement;
            el(id + 'Value').textContent = Math.round(100 * Number(slider.value) / Number(slider.max)) + '%';
        }
    }
    return { metadata, statistics, windowLabels };
}
