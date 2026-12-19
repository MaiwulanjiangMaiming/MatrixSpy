import * as crypto from 'crypto';
import { getCss } from './css';
import { getJs } from './js';

export function getHtml(version: string): string {
    const nonce = crypto.randomBytes(16).toString('base64');
    return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; worker-src blob:; img-src data:; base-uri 'none'; form-action 'none'">
<title>MatrixSpy</title>
<style nonce="${nonce}">${getCss()}</style></head>
<body>
<header>
    <button id="sidebarToggle" title="Variables" aria-controls="sidebar" aria-expanded="true">☰</button>
    <strong class="brand"><svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M1 1h5v5H1zm0 7h5v5H1zm0 7h5v4H1zm7-7h5v5H8zm0 7h5v4H8zm7 0h4v4h-4z"/><path opacity=".4" d="M8 1h5v5H8zm7 0h4v5h-4zm0 7h4v5h-4z"/></svg>MatrixSpy</strong>
    <span id="fileInfo"></span>
    <button id="exportBtn" class="primary" disabled title="Export data (Ctrl/Cmd+Alt+E)" data-zh="导出">Export</button>
    <button id="settingsBtn" title="Settings and shortcuts" aria-label="Settings">⚙</button>
</header>
<div id="layout">
    <aside id="sidebar">
        <div class="row"><strong data-zh="变量">Variables</strong> <span class="badge" id="count">0</span></div>
        <input type="search" id="sidebarSearch" aria-label="Filter variables" placeholder="Filter · type:complex">
        <div id="sidebarContent" role="tree" aria-label="Variables"></div>
    </aside>
    <main id="mainContent">
        <div id="notice" role="status">
            <h2 id="statusTitle" data-zh="正在读取 MAT 文件…">Reading MAT file…</h2>
            <progress id="progress" max="100"></progress><p id="statusText"></p>
            <button id="retryFile" hidden data-zh="重新读取">Retry</button>
        </div>
        <section id="preview" hidden>
            <nav id="breadcrumb" aria-label="Path"></nav>
            <div class="row"><h1 id="name"></h1><span id="type"></span><span class="grow"></span><span id="size"></span></div>
            <div id="details"></div>
            <div id="numeric" hidden>
                <section id="dimensions" hidden>
                    <div class="row">
                        <label><span data-zh="行轴">Rows</span><select id="rowAxis"></select></label>
                        <button id="swap" title="Swap row and column axes">⇄</button>
                        <label><span data-zh="列轴">Cols</span><select id="colAxis"></select></label>
                        <span class="grow"></span><span class="hint" data-zh="MATLAB 索引从 1 开始">MATLAB · 1-based</span>
                    </div>
                    <div id="slices"></div>
                    <div class="row" id="cine">
                        <button id="play" data-zh="▶ 播放">▶ Play</button>
                        <select id="playAxis" aria-label="Playback dimension"></select>
                        <select id="fps" aria-label="Playback speed"><option value="2">2 fps</option><option selected value="6">6 fps</option><option value="12">12 fps</option><option value="24">24 fps</option></select>
                        <span class="hint" data-zh="← → 切换">← → Step</span>
                    </div>
                </section>
                <div class="row controls">
                    <div class="seg" id="tabs"><button id="imageTab" data-zh="图像">Image</button><button id="tableTab" data-zh="表格">Table</button></div>
                    <select id="transform" aria-label="Centered transform" title="Centered transform · fftshift(fft2(ifftshift(A)))">
                        <option value="none" data-zh="原始平面">Original</option>
                        <option value="fft" data-zh="中心化 FFT">FFT · centered</option>
                        <option value="ifft" data-zh="中心化 IFFT">IFFT · centered</option>
                    </select>
                    <select id="mode" aria-label="Complex component">
                        <option value="magnitude" data-zh="幅值">Magnitude</option>
                        <option value="phase" data-zh="相位 (rad)">Phase (rad)</option>
                        <option value="real" data-zh="实部">Real</option>
                        <option value="imag" data-zh="虚部">Imaginary</option>
                    </select>
                    <button id="log" title="ln(1 + |value|)">log1p |x|</button>
                    <span class="grow"></span>
                    <button id="valueSearchBtn" data-zh="查值">Find value</button>
                </div>
                <div class="row" id="region" hidden>
                    <span class="hint" id="sampling"></span>
                    <label><span data-zh="行">Row</span><input id="goRow" class="index" type="number" min="1" value="1"></label>
                    <label><span data-zh="列">Col</span><input id="goCol" class="index" type="number" min="1" value="1"></label>
                    <button id="inspect" data-zh="原始分辨率">Native tile</button>
                    <button id="overview" data-zh="全图">Overview</button>
                </div>
                <div id="search" hidden>
                    <div class="row"><input id="vsInput" class="grow" aria-label="Find value" placeholder="≥1 → >=1, == NaN, <0, Inf"><button class="primary" id="vsGoBtn" data-zh="查找">Find</button><button id="vsCloseBtn" title="Close">×</button></div>
                    <div id="vsResults"></div>
                </div>
                <div id="frameStatus" role="status" hidden><span id="frameHint"></span> <button id="retry" hidden data-zh="重试">Retry</button></div>
                <div id="frame" hidden>
                    <div id="imageTools">
                        <div class="row">
                            <select id="colormapSelect" aria-label="Colormap"></select>
                            <div class="seg"><button id="canvasZoomOut" title="Zoom out">−</button><button id="canvasZoomReset" title="Fit">Fit</button><button id="actual" title="Actual pixels">1:1</button><button id="canvasZoomIn" title="Zoom in">+</button></div>
                            <div class="seg"><button id="rotateLeft" title="Rotate left">↶</button><button id="rotateRight" title="Rotate right">↷</button><button id="flipH" title="Flip horizontal">↔</button><button id="flipV" title="Flip vertical">↕</button></div>
                            <span class="grow"></span>
                            <div class="seg"><button id="roiBtn" title="Drag a rectangular region">ROI</button><button id="lineBtn" title="Drag a line" data-zh="线剖面">Profile</button></div>
                        </div>
                        <div class="row levels">
                            <label class="grow"><span data-zh="窗位">Level</span><input type="range" id="windowLevel" min="0" max="1000" value="500"></label>
                            <label class="grow"><span data-zh="窗宽">Width</span><input type="range" id="windowWidth" min="1" max="1000" value="1000"></label>
                            <button id="lock" title="Keep numerical window across frames" data-zh="锁定">Lock</button><button id="auto" data-zh="自动">Auto</button>
                        </div>
                    </div>
                    <div id="viewer"><div id="bitmap"><div id="plane"><canvas id="imageCanvas" role="img" aria-label="Matrix"></canvas><canvas id="overlay" aria-hidden="true"></canvas></div></div></div>
                    <div class="row" id="legend"><span id="low"></span><canvas id="colorbar" width="256" height="1"></canvas><span id="high"></span></div>
                    <div id="table" hidden></div>
                    <div id="chart" hidden></div>
                    <div class="row" id="readout"><output id="cursor" class="grow"></output><button id="copy" data-zh="复制">Copy</button></div>
                    <div id="measurement" hidden></div>
                    <div class="row statsTitle"><strong id="scope"></strong><span class="grow"></span><button id="expandHistogramBtn" data-zh="直方图">Histogram</button></div>
                    <div id="stats"></div>
                    <div id="distribution"><canvas id="histogram" height="64" width="720"></canvas><p id="histStatus"></p></div>
                </div>
            </div>
            <div id="whole" hidden><button id="wholeBtn" data-zh="统计整个原始变量">Scan original variable</button><pre id="wholeStats"></pre></div>
            <details id="source"><summary data-zh="变量元数据">Variable metadata</summary><pre id="metadata"></pre></details>
        </section>
    </main>
</div>
<dialog id="settings">
    <div class="row"><h2 class="grow">MatrixSpy <small id="version"></small></h2><button id="closeSettingsBtn" title="Close">×</button></div>
    <label><span data-zh="主题">Theme</span><select id="theme"><option value="auto">VS Code</option><option value="light" data-zh="浅色">Light</option><option value="dark" data-zh="深色">Dark</option></select></label>
    <p data-zh="快捷键 · ← → 切层，空格播放，T 切换表格，I 图像，C / Shift+C 配色，+/− 缩放，0 适应窗口，Esc 清除测量。">← → Step · Space Play · T Table · I Image · C / Shift+C Palette · +/− Zoom · 0 Fit · Esc Clear selection</p>
    <p data-zh="图像中单击固定读数。右键复制坐标、数值或一行。选择 ROI 或线剖面后拖动鼠标。">Click a pixel to pin its value. Right-click to copy a coordinate, value or row. Select ROI or Profile and drag to measure.</p>
    <p data-zh="红色为 NaN，蓝色为无穷值。统计使用当前视图中的有限值。">Red marks NaN, blue marks infinity. Statistics use finite samples in the current view.</p>
    <div class="row"><button id="githubLink">GitHub</button><button id="starLink">★ Star</button><button id="feedbackLink" data-zh="反馈">Feedback</button><button id="contactLink">Contact Me (中/EN)</button></div>
</dialog>
<dialog id="histDialog"><div class="row"><strong class="grow" data-zh="分布">Distribution</strong>
<select id="bins" aria-label="Bins"><option>32</option><option selected>64</option><option>128</option><option>256</option></select>
<label><input type="checkbox" id="logY">log Y</label><button id="histClose" title="Close">×</button></div>
<canvas width="1000" height="400" id="fullHistogram"></canvas><p id="binValue"></p></dialog>
<div id="context" hidden></div>
<script nonce="${nonce}">${getJs(version)}</script>
</body></html>`;
}
