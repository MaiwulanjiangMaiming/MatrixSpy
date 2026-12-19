// Invoked by verify.py with a fresh directory. Only the VS Code API is replaced.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const [compiled, python] = process.argv.slice(2);
const extensionPath = path.resolve(compiled, '..');
const vscode = {workspace: {getConfiguration: () => ({
    get: (setting, fallback) => setting === 'pythonPath' ? python : fallback
})}};
function load(moduleName, substitutions = {}) {
    const file = path.resolve(compiled, moduleName + '.js');
    const local = createRequire(file), exports = {};
    new Function('require', 'exports', fs.readFileSync(file, 'utf8'))(
        id => id === 'vscode' ? vscode : substitutions[id] || local(id), exports
    );
    return exports;
}
const {PythonBridge} = load('ipc/PythonBridge');
const fileContext = load('utils/fileContext');
const {generatePythonCode, generateMatlabCode} = load('commands/generateCode', {
    '../extension': {}, '../utils/fileContext': fileContext
});
const {fileFingerprint} = fileContext;
const selected = {
    axes:[2,0], indices:[0,7,0], region:[1,2,10,13],
    transform:'none', mode:'magnitude', window:[0,40000], colormap:'grayscale'
};
const rename = (oldName, newName) => ({op:'rename', oldName, newName});
const scripts = [];

function generate(src, label, variable, view) {
    const stem = 'case_' + label + '_' + scripts.length;
    fs.writeFileSync(stem+'.py', generatePythonCode(src,variable,view), {flag:'wx'});
    fs.writeFileSync(stem+'.m', generateMatlabCode(src,variable,view), {flag:'wx'});
    scripts.push({stem,label,variable});
}

async function main(){
    const bridge = new PythonBridge({extensionPath});
    try {
        for (const label of ['4','6','7','73','exact']) {
            const file = path.resolve('native'+label+'.mat');
            const doc = await bridge.parseFile(file);
            assert(doc.success, doc.error);
            assert.equal(doc.fingerprint, fileFingerprint(file));
            const target = path.resolve('saved'+label+'.mat');
            const edits = [rename('col','renamedColumn'), {op:'delete',name:'row'}, {op:'add',name:'zero',value:0}];
            const request = {source_path:file, fingerprint:doc.fingerprint, dest_fingerprint:null, edits};
            const result = await bridge.saveFile(target,request);
            assert(result.success,result.error);
            assert.equal(result.fingerprint, fileFingerprint(target));
            const reread = await bridge.parseFile(target);
            assert(!('row' in reread.data) && !('col' in reread.data));
            assert.deepEqual(reread.data.renamedColumn.original_shape, [3,1]);

            // Simulate undo after a successful save, using the immutable original.
            const undo = await bridge.saveFile(target,{...request, edits:[], dest_fingerprint:result.fingerprint});
            assert(undo.success, undo.error);
            assert.deepEqual(fs.readFileSync(file),fs.readFileSync(target));
            const redo = await bridge.saveFile(target,{...request,dest_fingerprint:undo.fingerprint});
            assert(redo.success, redo.error);
            const rejected = await bridge.saveFile(target,{...request, dest_fingerprint:redo.fingerprint, edits:[rename('col','_bad')]});
            assert(!rejected.success);
            const stale = await bridge.saveFile(target,{...request,dest_fingerprint:'stale'});
            assert(!stale.success);
            assert.equal(fileFingerprint(target),redo.fingerprint);

            async function output(format,variable,view) {
                const dest = path.resolve('export'+label+'.'+format);
                const result = await bridge.exportData({path:file,fingerprint:doc.fingerprint,format,variable,view,
                    dest_path:dest,dest_fingerprint:null});
                assert(result.success,format+' '+result.error);
                assert.equal(result.fingerprint,fileFingerprint(dest));
            }
            if (label === 'exact') {
                await output('npy','big');
                await output('json','');
                await output('xlsx','big');
                continue;
            }
            if (label === '4') {
                generate(file,label,'plane');
                continue;
            }
            await output('hdf5','echo');
            await output('npy','echo',selected);
            await output('png','echo',selected);
            await output('csv','D.vol',selected);
            await output('json','');
            await output('xlsx','row');
            generate(file,label,'echo',selected);
            generate(file,label,'echo',{...selected,transform:'fft',mode:'phase',logMode:true,window:[0,2]});
            for (const name of ['D','D.vol','cube','mask','empty','cells.{2}','S']) {
                generate(file,label,name);
            }
            assert.equal(doc.fingerprint,fileFingerprint(file));
        }
        fs.writeFileSync('scripts.json',JSON.stringify(scripts),{flag:'wx'});
        console.log('Bridge verified 5 saves, 5 undo/redo cycles, 10 rejected writes and 21 exports.');
    } finally {
        await bridge.dispose();
    }
}
main().catch(err => {console.error(err);process.exitCode=1;});
