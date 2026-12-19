import type { ExtensionToWebview, WebviewToExtension } from '../types/messages';
import type { Plane, Spec, planeTools } from './plane';

type SliceReply = Extract<ExtensionToWebview, { command: 'sliceLoaded' }>;

/**
 * Each panel owns one scheduler. Its lifetime is a document URI. A document
 * revision invalidates every frame, including in-flight prefetches. The cache
 * stores native samples; changing color, window or component never refetches.
 */
export function planeTransport(
    tools: ReturnType<typeof planeTools>,
    send: (message: WebviewToExtension) => void,
    render: (plane: Plane, spec: Spec) => void,
    fail: (error: string) => void
) {
    const cache = new Map<string, Plane>();
    const pending = new Map<number, { key: string; spec: Spec; timer: ReturnType<typeof setTimeout> }>();
    const limit = 48 * 1024 * 1024;
    let bytes = 0;
    let wanted = '';
    let queued: Spec | undefined;
    // A hidden panel may be recreated while the previous context's replies are
    // in transit. Keep request IDs distinct across Webview initializations.
    let counter = Math.floor(Math.random() * 2 ** 32) * 1048576;
    const keyOf = (s: Spec) =>
        JSON.stringify([s.revision, s.variableName, s.axes, s.indices, s.region, s.stride, s.transform]);

    function remember(key: string, data: Plane) {
        if (data.bytes > limit) {
            return;
        }
        bytes -= cache.get(key)?.bytes ?? 0;
        cache.delete(key);
        bytes += data.bytes;
        cache.set(key, data);
        while (bytes > limit || cache.size > 48) {
            const oldest = cache.keys().next().value as string;
            bytes -= cache.get(oldest)!.bytes;
            cache.delete(oldest);
        }
    }

    function request(spec: Spec, prefetch = false) {
        const key = keyOf(spec);
        if (!prefetch) {
            wanted = key;
            queued = undefined;
        }
        const cached = cache.get(key);
        if (cached) {
            if (!prefetch) {
                remember(key, cached);
                render(cached, spec);
            }
            return;
        }
        if ([...pending.values()].some((item) => item.key === key)) {
            return;
        }
        if (prefetch && pending.size > 0) {
            return;
        }
        // A held arrow key can easily outpace disk I/O. Keep just the latest
        // unsent frame instead of filling the daemon's queue with old slices.
        if (pending.size >= 3) {
            queued = spec;
            return;
        }
        const requestId = ++counter;
        const timer = setTimeout(() => {
            pending.delete(requestId);
            if (key === wanted) {
                fail('Plane request timed out');
            }
            if (queued) {
                request(queued);
            }
        }, 65000);
        pending.set(requestId, { key, spec, timer });
        const axis = Math.max(
            0,
            spec.indices.findIndex((_, d) => !spec.axes.includes(d))
        );
        send({ ...spec, command: 'loadSlice', requestId, axis, index: spec.indices[axis], precision: 'native' });
    }

    function receive(message: SliceReply) {
        const item = pending.get(message.requestId);
        if (!item) {
            return;
        }
        const { key, spec } = item;
        if (message.revision !== spec.revision || message.variableName !== spec.variableName) {
            return;
        }
        clearTimeout(item.timer);
        pending.delete(message.requestId);
        try {
            const d = message.data;
            if (!message.success || !d) {
                throw new Error(message.error || 'Could not load plane');
            }
            const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
            if (
                (message.axes && !same(spec.axes, message.axes)) ||
                (message.indices && !same(spec.indices, message.indices)) ||
                (message.transform && message.transform !== spec.transform) ||
                (message.stride && message.stride !== spec.stride) ||
                (message.region && !same(spec.region, message.region)) ||
                (d.axes && !same(spec.axes, d.axes)) ||
                (d.indices && !same(spec.indices, d.indices)) ||
                ('transform' in d && d.transform !== spec.transform) ||
                (d.stride && d.stride !== spec.stride) ||
                (spec.region && d.region && !same(spec.region, d.region))
            ) {
                throw new Error('Plane coordinates did not match the request');
            }
            if (
                spec.region &&
                !same(
                    d.shape,
                    spec.region.slice(2).map((n) => Math.ceil(n / spec.stride))
                )
            ) {
                throw new Error('Plane dimensions did not match the request');
            }
            const data = tools.decode(d);
            remember(key, data);
            if (wanted === key) {
                render(data, spec);
            }
        } catch (err) {
            if (wanted === key) {
                fail(err instanceof Error ? err.message : String(err));
            }
        } finally {
            if (queued) {
                request(queued);
            }
        }
    }

    function invalidate() {
        wanted = '';
        queued = undefined;
    }

    function clear() {
        invalidate();
        cache.clear();
        bytes = 0;
        for (const task of pending.values()) {
            clearTimeout(task.timer);
        }
        pending.clear();
    }

    return { request, receive, invalidate, clear };
}
