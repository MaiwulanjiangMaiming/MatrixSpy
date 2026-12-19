// Run against the compiled extension. Only the VS Code configuration API is
// substituted. PythonBridge runs the real MatrixSpy daemon over stdio.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');

if (!process.argv[2] || !process.argv[3]) {
    throw new Error('Usage: node tests/native/verify_bridge.cjs <samples> <python> [compiled-out]');
}
const samples = path.resolve(process.argv[2]);
const python = path.resolve(process.argv[3]);
const extensionPath = process.argv[4] ? path.resolve(process.argv[4],'..') : path.resolve(__dirname, '../../extension');
const output = process.argv[4] || path.join(extensionPath, 'out');
const bridgeFile = path.resolve(output, 'ipc/PythonBridge.js');
const requireFromBridge = createRequire(bridgeFile);
const vscode = {workspace: {getConfiguration() {
    return {get: (name, fallback) => name === 'pythonPath' ? python : fallback};
}}};
const api = {};
new Function('require', 'exports', fs.readFileSync(bridgeFile, 'utf8'))(
    id => id === 'vscode' ? vscode : requireFromBridge(id), api
);
const file = v => path.join(samples, 'native' + v + '.mat');

async function verify() {
    const bridge = new api.PythonBridge({extensionPath});
    try {
        const env = await api.PythonBridge.checkDependencies(python);
        assert.equal(env.allDependenciesMet, true, 'Install matrix dependencies in the requested Python.');
        assert.equal(fs.realpathSync(env.effectivePath), fs.realpathSync(python), 'Wrong Python selected');
        let count = 0;
        for (const v of [4, 6, 7, 73]) {
            const source = file(v);
            const doc = await bridge.parseFile(source);
            const d = doc.data;
            assert.ok(doc.fingerprint);
            assert.deepEqual(d.col.original_shape, [3,1]);
            assert.deepEqual(d.row.original_shape, [1,3]);
            if (v === 4) {
                assert.deepEqual(d.plane.shape, [31,41]);
                assert.equal(d.plane.data[1][0], 1763);
                console.log('Level 4 shape, orientation and test value passed');
                continue;
            }
            assert.deepEqual(d.cells.data, [11,21,12,22]);
            assert.deepEqual(d.cube.shape, [2,1,3,4]);
            assert.deepEqual(d.empty.shape, [0,5]);
            assert.equal(d.S.sparsity, 0.9);
            assert.equal(d.mask.dtype, 'bool');
            assert.equal(d.vol.dtype, 'float64');
            assert.equal(d.echo.dtype, 'complex64');
            assert.equal(d.echo.complex, true);
            const dims = [31,41,43];
            for (const variable of ['vol','D.vol','echo']) {
                const complex = variable === 'echo';
                for (let axis = 0; axis < 3; axis++) {
                    const [row, col] = [0,1,2].filter(k => k !== axis);
                    const [h,w] = [dims[row],dims[col]];
                    for (const index of [0,1,dims[axis]-1]) {
                        const key = [v, variable, axis, index].join('/');
                        const reply = await bridge.loadSlice(source,variable,axis,index,
                            {precision:'native',fingerprint:doc.fingerprint});
                        assert.equal(reply.variable_name, variable, key);
                        const {shape,encoding,encoded_data} = reply.data;
                        assert.deepEqual(shape,[h,w],key);
                        assert.equal(encoding, complex ? 'float32' : 'float64',key);
                        const buffer = Buffer.from(encoded_data,'base64');
                        assert.equal(buffer.length,h*w*8,key);
                        const xyz = [0,0,0];
                        xyz[axis] = index;
                        for (let i=0; i<h; i++) {
                            xyz[row] = i;
                            for (let j=0; j<w; j++) {
                                xyz[col] = j;
                                const expected = 1763*xyz[0] + 43*xyz[1] + xyz[2];
                                const offset = 8*(i*w+j);
                                if (complex) {
                                    assert.equal(buffer.readFloatLE(offset),expected,key);
                                    assert.equal(buffer.readFloatLE(offset+4),expected+10,key);
                                } else {
                                    assert.equal(buffer.readDoubleLE(offset),expected,key);
                                }
                            }
                        }
                        count++;
                    }
                }
            }
            await assert.rejects(bridge.loadSlice(source,'missing.vol',0,0));
            bridge.closeFile(source);
            console.log(path.basename(source), '27 planes passed');
        }
        assert.equal(count, 81);
        for (const [first,second] of [[6,7],[7,73]]) {
            const result = await bridge.compareFiles(file(first),file(second));
            assert.deepEqual(result.modified,[]);
            assert.deepEqual(result.uncomparable,[]);
            assert.deepEqual(result.failed,[]);
            assert.equal(result.unchanged.length,11);
            assert.equal(result.diff_details.echo.diff_abs_max,0);
            console.log(first, 'vs', second, 'all 11 variables equal');
        }
        console.log('Verified 81/81 planes, 2/2 file comparisons');
    } finally {
        await bridge.dispose();
    }
}

verify().catch(error => {console.error(error); process.exitCode=1;});
