'use strict';
// Optional browser test. The host webview channel is substituted, while all
// numeric data comes through the production PythonBridge and daemon.
const {chromium} = require('playwright-core');
const {execFileSync} = require('node:child_process');
const {createRequire} = require('node:module');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

if (!process.argv[2]) { throw new Error('Usage: node tests/webview/smoke.cjs <python> [screenshots] [extension-path]'); }
const python = path.resolve(process.argv[2]);
const screenshots = process.argv[3];
const extensionPath = path.resolve(process.argv[4] || path.join(__dirname,'../../extension'));
const out = path.join(extensionPath, 'out');
const {getHtml} = require(path.join(out,'webview/html'));
const {compareHtml} = require(path.join(out,'commands/compareViewer'));
const {version} = require(path.join(extensionPath,'package.json'));
const bridgeFile = path.join(out,'ipc/PythonBridge.js');
const requireFromBridge = createRequire(bridgeFile);
const vscode = {workspace: {getConfiguration: () => ({get: (name,fallback) => name === 'pythonPath' ? python : fallback})}};
const api = {};
new Function('require','exports', fs.readFileSync(bridgeFile,'utf8'))(
    name => name === 'vscode' ? vscode : requireFromBridge(name), api
);

// Check one table cell (raw value, full MATLAB coordinates and path) on
// every plane that tests/native/verify_bridge.cjs verifies element by element.
async function nativeTable(page, v) {
    const text = id => page.locator('#'+id).textContent();
    const select = async (variable,numeric=true) => {
        // vol and D.vol have the same leaf label. Dispatch synchronously before
        // looking at either label, or a previous loaded frame could look ready.
        await page.evaluate(variableName => window.dispatchEvent(new MessageEvent(
            'message', {data:{command:'showVariable',variableName}}
        )), variable);
        assert.equal(await text('name'),variable.split('.').pop());
        if (numeric) { await page.locator('#frame').waitFor(); }
    };
    await page.locator('#welcome').waitFor();
    await select(v === 4 ? 'plane' : 'vol');
    await page.locator('#tableTab').click();
    if (v === 4) {
        assert.equal(await page.locator('tbody tr:nth-child(2) td').first().textContent(),'1763');
    } else {
        for (const variable of ['vol','D.vol','echo']) {
            await select(variable);
            for (const axis of [0,1,2]) {
                const dims = [31,41,43], [row,col] = [0,1,2].filter(d=>d!==axis);
                await page.locator('#rowAxis').selectOption(String(row));
                await page.locator('#colAxis').selectOption(String(col));
                for (const index of [0,1,dims[axis]-1]) {
                    const ctl = page.locator('#sliceValue'+axis);
                    await ctl.fill(String(index+1));
                    await ctl.blur();
                    await page.locator('#frame').waitFor();
                    const cell = page.locator('tbody tr:nth-child(2) td').nth(1);
                    const coords = [1,1,1];
                    coords[axis] = index;
                    const expected = 1763*coords[0]+43*coords[1]+coords[2];
                    const label = await cell.getAttribute('title');
                    const prefix = variable+'('+coords.map(x=>x+1).join(', ')+') = '+expected;
                    const full = prefix+(variable==='echo' ? '+'+(expected+10)+'i' : '');
                    assert.equal(label.split('   →')[0],full);
                }
            }
        }
        await select('empty',false);
        assert.equal(await text('details'),'空数组');
        await select('S',false);
        assert.match(await text('details'),/90\.0000%/);
        await select('cells.{2}',false);
        assert.equal(await text('details'),'21');
        await select('cube');
        assert.match(await text('scope'),/2×3/);
        await select('mask');
        assert.equal(await page.locator('tbody td').first().textContent(),'1');
    }
    await select('col');
    assert.equal(await page.locator('tbody tr').count(),3);
    await select('row');
    assert.equal(await page.locator('tbody tr').count(),1);
}

async function run() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),'matrixspy-smoke-'));
    const files = ['scan.mat','repeat.mat'].map(f => path.join(dir,f));
    const bridge = new api.PythonBridge({extensionPath});
    const errors = [];
    let browser;
    try {
        execFileSync(python,['-B', path.join(__dirname,'cases.py'),dir]);
        const data = await bridge.parseFile(files[0]);
        if (screenshots) { fs.mkdirSync(screenshots,{recursive:true}); }
        const snapshot = async (page,label) => {
            if (screenshots) { await page.screenshot({path:path.join(screenshots,label+'.png'),fullPage:true}); }
        };
        async function message(m,file,parsed) {
            if (m.command === 'ready') { return {command:'fileLoaded',revision:1,data:parsed,customColormaps:{}}; }
            if (m.command === 'loadSlice') {
                const result = await bridge.loadSlice(file,m.variableName,m.axis,m.index,{...m,fingerprint:parsed.fingerprint});
                return {...m,command:'sliceLoaded',success:true,data:result.data};
            }
            if (m.command === 'loadStats') {
                const result = await bridge.loadStats(file,m.variableName,parsed.fingerprint);
                return {...m,command:'statsLoaded',...result};
            }
            if (m.command === 'compare') {
                const {rtol,atol,equal_nan} = m;
                const summary = await bridge.compareFiles(...files,{rtol,atol,equal_nan});
                return {id:m.id,command:'summary',names:['scan.mat','repeat.mat'],summary};
            }
            if (m.command === 'pair') {
                const pair = await Promise.all(files.map(f=>bridge.loadSlice(f,m.variable,0,0,{...m,precision:'native'})));
                return {id:m.id,command:'pair',payloads:pair.map(p=>p.data)};
            }
        }
        browser = await chromium.launch({headless:true});
        const newPage = async (html,file=files[0],parsed=data) => {
            const page = await browser.newPage({viewport:{width:680,height:1120},locale:'zh-CN'});
            page.setDefaultTimeout(10000);
            page.on('pageerror',e=>errors.push(e.message));
            page.on('console',m=>{ if(m.type()==='error'){errors.push(m.text());} });
            await page.exposeFunction('send',m=>message(m,file,parsed));
            await page.evaluate(()=>{
                let state;
                window.acquireVsCodeApi = () => ({
                    getState:()=>state,
                    setState:v=>{state=structuredClone(v);},
                    postMessage:m=>send(m).then(response=>{if(response){window.postMessage(response,'*');}})
                });
            });
            await page.setContent(html);
            // Simulate the CSS variables that VS Code supplies to each panel.
            await page.evaluate(()=>{
                const root = document.documentElement;
                for (const [name,value] of Object.entries({
                    'font-size':'13px','font-family':'-apple-system,sans-serif','editor-font-family':'monospace',
                    'sideBar-background':'#17202c','editor-foreground':'#e4edf6','foreground':'#e4edf6',
                    'editor-inactiveSelectionBackground':'#223040','editorWidget-background':'#17202c',
                    'list-hoverBackground':'#23334a','textLink-foreground':'#78ccff',
                    'editorWarning-foreground':'#ef9a3c','testing-iconPassed':'#4ec9b0',
                    'panel-border':'#334458','descriptionForeground':'#a4b4c7','input-foreground':'#e4edf6',
                    'editor-background':'#111821','input-background':'#17202c','button-background':'#126597',
                    'button-foreground':'white','button-secondaryBackground':'#23334a','button-secondaryForeground':'#e4edf6'
                })) { root.style.setProperty('--vscode-'+name,value); }
                root.style.color='#e4edf6';
                root.style.background='#111821';
            });
            return page;
        };
        const page = await newPage(getHtml(version));
        const frame = page.locator('#frame');
        const read = async () => {
            await frame.waitFor({state:'visible'});
            await page.waitForFunction(()=>!document.getElementById('cursor').textContent.includes('undefined'));
        };
        const inspectWidth = async () => {
            const [width,scrollWidth] = await page.locator('main').evaluate(m=>[m.clientWidth,m.scrollWidth]);
            assert.equal(width,scrollWidth,'Overflow in main panel');
        };
        const select = async variableName => {
            await page.evaluate(v=>window.postMessage({command:'showVariable',variableName:v},'*'),variableName);
            await page.waitForFunction(name=>document.getElementById('name').textContent===name,variableName);
            await read();
        };
        await page.locator('#welcome').waitFor();
        await page.locator('#settingsBtn').click();
        await page.locator('#themeLight').click();
        assert.equal(await page.locator('body').evaluate(b=>b.classList.contains('theme-light')),true);
        await page.locator('#themeDark').click();
        await page.locator('#themeAuto').click();
        await page.locator('#closeSettingsBtn').click();
        await page.locator('[data-path="signal"] .leaf').click();
        await read();
        assert.equal(await page.locator('.stat-item').count(),9);
        assert.equal(await page.locator('#advanced').isVisible(),false);
        await inspectWidth();
        const classic = await page.locator('.stat-value').first().evaluate(e=>({
            side: document.getElementById('sidebar').clientWidth,
            font: getComputedStyle(e).fontSize,
            cards: e.closest('.stat-item').getBoundingClientRect().y,
            tabs: document.getElementById('tabs').getBoundingClientRect().y
        }));
        assert.equal(classic.side,279);
        assert.equal(classic.font,'18px');
        assert(classic.cards < classic.tabs);
        await snapshot(page,'portrait');
        await page.locator('#more').click();
        async function drag(tool) {
            await page.locator(tool).click();
            const image = page.locator('#imageCanvas');
            await image.evaluate(el=>el.scrollIntoView({block:'center'}));
            const box = await image.boundingBox();
            await page.mouse.move(box.x+box.width*32.5/128,box.y+box.height*24.5/96);
            await page.mouse.down();
            await page.mouse.move(box.x+box.width*102.5/128,box.y+box.height*57.5/96,{steps:5});
            await page.mouse.up();
            await page.locator('#measurement').waitFor();
        }
        await drag('#roiBtn');
        assert.match(await page.locator('#measurement').textContent(),/N 2414/);
        await snapshot(page,'roi');
        await drag('#lineBtn');
        const profile = page.locator('#measurement canvas');
        await profile.waitFor();
        await profile.hover({position:{x:2,y:5}});
        assert.match(await page.locator('#cursor').textContent(),/signal\(25, 33, 1, 1\)/);
        await snapshot(page,'profile');
        await page.locator('#transform').selectOption('fft');
        await read();
        await page.locator('#log').click();
        await page.locator('#colormapSelect').selectOption('viridis');
        await snapshot(page,'kspace');
        await page.locator('#mode button[value=phase]').click();
        await read();
        await page.locator('#rowAxis').selectOption('2');
        await read();
        assert.match(await page.locator('#scope').textContent(),/7×128/);
        await page.locator('#play').click();
        await page.waitForFunction(()=>Number(document.getElementById('sliceValue3').value)>1);
        await page.locator('#play').click();
        await read();
        await page.locator('#wholeBtn').click();
        await page.waitForFunction(()=>document.querySelector('#wholeStats').textContent.includes('min'));
        await page.setViewportSize({width:380,height:820});
        await inspectWidth();
        await snapshot(page,'narrow');
        await page.setViewportSize({width:1240,height:900});
        await select('image');
        await inspectWidth();
        await page.locator('#imageCanvas').waitFor();
        await snapshot(page,'wide');
        const pixel = await page.locator('#imageCanvas').evaluate(c=>Array.from(c.getContext('2d').getImageData(511,639,1,1).data));
        assert.deepEqual(pixel,[253,231,37,255],'Worker pixel');
        await page.locator('#tableTab').click();
        await page.locator('#gotoTableRow').fill('640');
        await page.locator('#gotoTableRow').press('Enter');
        await page.locator('#gotoTableRow').blur();
        await page.waitForFunction(()=>document.querySelector('tbody tr:last-child th')?.textContent==='640');
        await select('uint');
        assert.equal(await page.locator('tbody td').first().textContent(),'9007199254740993');
        await page.locator('#find').click();
        await page.fill('#vsInput','==9007199254740994');
        await page.locator('#vsGoBtn').click();
        assert.equal(await page.locator('#vsResults button').textContent(),'(1, 2)');
        await select('vector');
        await page.locator('#imageTab').click();
        await snapshot(page,'vector');
        console.log('Plane, ROI, profile, FFT, axes, cine, statistics, worker rendering, table, uint64 and search passed.');

        const compare = await newPage(compareHtml(true));
        const plots = compare.locator('#plots');
        await plots.waitFor();
        assert((await compare.locator('.summary-card').count())>=4);
        await compare.locator('#comparisonRows button').first().click();
        await plots.waitFor();
        await compare.locator('#maximum').click();
        await plots.waitFor();
        const values = compare.locator('#values');
        console.log('Maximum:', await values.textContent());
        assert.match(await values.textContent(),/\(62, 42, 5, 3\)/);
        await snapshot(compare,'compare-portrait');
        await compare.locator('#invalid').click();
        await plots.waitFor();
        assert.match(await values.textContent(),/\(18, 52, 4, 2\)/);
        await compare.locator('#mode').selectOption('phase');
        await compare.locator('#metric').selectOption('outside');
        await compare.locator('#zoom').selectOption('4');
        await plots.waitFor();
        await compare.locator('#dimensions select').first().selectOption('2');
        await plots.waitFor();
        await compare.setViewportSize({width:380,height:820});
        await snapshot(compare,'compare-narrow');
        assert.ok(await compare.evaluate(()=>document.body.scrollWidth<=innerWidth));
        await compare.setViewportSize({width:1240,height:900});
        await compare.locator('#atol').fill('3');
        await compare.locator('#run').click();
        await plots.waitFor();
        const info = await compare.locator('#details').textContent();
        console.log('Tolerance:', info);
        assert.match(info,/超差 2 /);
        await compare.locator('#maximum').click();
        await plots.waitFor();
        const canvas = compare.locator('canvas').first();
        await canvas.hover({position:{x:22,y:7}});
        const markers = await compare.locator('figure span').evaluateAll(nodes=>nodes.map(n=>n.style.left+','+n.style.top));
        assert.equal(new Set(markers).size,1);
        await snapshot(compare,'compare-wide');
        assert.deepEqual(errors,[]);
        console.log('Comparison, maximum and non-finite jumps, zoom, phase, tolerance, linked cursor and portrait checks passed. No page or CSP errors.');
        for (const v of [4,6,7,73]) {
            const file = path.resolve(__dirname,'../native/fixtures/native'+v+'.mat');
            const native = await newPage(getHtml(version), file, await bridge.parseFile(file));
            await nativeTable(native,v);
            await native.close();
            bridge.closeFile(file);
        }
        assert.deepEqual(errors,[]);
        console.log('MATLAB v4 orientation and 81 native v6/v7/v7.3 plane readouts passed.');
    } catch (error) {
        console.error(errors);
        throw error;
    } finally {
        await browser?.close();
        await bridge.dispose();
        fs.rmSync(dir,{recursive:true,force:true});
    }
}
run().catch(err=>{console.error(err);process.exitCode=1;});
