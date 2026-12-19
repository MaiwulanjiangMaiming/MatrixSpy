import { classicView } from './classic';
import { palettes } from './colorMaps';
import { graphics } from './graphics';
import { paint, planeTools } from './plane';
import { planeTransport } from './transport';
import { variableTree } from './tree';
import { startViewer } from './viewer';

/** Factories are compiled and type-checked as modules. The browser gets
 * self-contained functions, never a Node loader or dynamic evaluation. */
export function getJs(version: string): string {
    const deps = [planeTools, paint, graphics, variableTree, planeTransport, classicView];
    const args = deps
        .map((fn) => fn.toString())
        .concat(JSON.stringify(palettes), JSON.stringify(version).replace(/</g, '\\u003c'));
    return ('"use strict";(' + startViewer.toString() + ')(' + args.join(',') + ');').replace(
        /<\/script/gi,
        '<\\/script'
    );
}
