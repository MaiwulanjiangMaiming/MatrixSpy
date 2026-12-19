import * as crypto from 'crypto';
import { getCss } from './css';
import { getJs } from './js';

export function getHtml(version: string): string {
    const nonce = crypto.randomBytes(16).toString('base64');
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; worker-src blob:; img-src data:; base-uri 'none'; form-action 'none';">
    <title>MatrixSpy</title>
    <style nonce="${nonce}">${getCss()}</style>
</head>
<body>
    <div class="app">
        <div class="sidebar" id="sidebar">
            <div class="sidebar-header">
                <span class="sidebar-title">Variables</span>
                <button class="sidebar-toggle" id="sidebarToggle" title="Hide sidebar">◀</button>
            </div>
            <div class="sidebar-search">
                <input type="text" id="sidebarSearch" aria-label="Search variables" title="Filter by name or type:complex" placeholder="🔍 Search variables..." />
            </div>
            <div class="sidebar-content" id="sidebarContent" role="tree" aria-label="Variables">
            </div>
        </div>
        <div class="main-wrapper">
            <div class="header">
                <div class="header-left">
                    <button class="icon-button header-toggle visible" id="headerToggle" aria-controls="sidebar" aria-expanded="true" title="Show sidebar">☰</button>
                    <h1>🔍 MatrixSpy</h1>
                </div>
                <div class="header-right">
                    <span class="file-info" id="fileInfo">-</span>
                    <button class="icon-button" id="exportBtn" disabled title="Export data (Cmd/Ctrl+Alt+E)" aria-label="Export data">📤</button>
                    <button class="icon-button" id="settingsBtn" title="Settings" aria-label="Settings">⚙️</button>
                </div>
            </div>
            <main class="content" id="mainContent">
                <div class="success" id="notice" role="status">
                    <div class="success-icon">⏳</div>
                    <h2 id="statusTitle">Loading...</h2>
                    <p id="statusText">Please wait...</p>
                    <progress id="progress" max="100"></progress>
                    <button id="retryFile" hidden data-zh="重新读取">Retry</button>
                </div>
                <div class="success" id="welcome" hidden>
                    <div class="success-icon">✅</div>
                    <h2>File loaded successfully!</h2>
                    <p>Variables: <span id="count"></span></p>
                    <p>Click a variable in the <span class="highlight">sidebar</span> (left)</p>
                    <p>to view its data here</p>
                </div>
                <section class="variable-preview" id="preview" hidden>
                    <nav id="breadcrumb" aria-label="Path"></nav>
                    <div class="preview-header">
                        <div class="preview-title" id="name"></div>
                        <div class="preview-meta"><span id="type"></span><span id="size"></span></div>
                    </div>
                    <div class="preview-content">
                        <div id="details"></div>
                        <section id="numeric" hidden>
                            <div id="summary" hidden>
                                <div id="stats" class="stats-grid"></div>
                                <div id="percentiles" class="stats-grid"></div>
                                <div class="stats-extra" id="counts"></div>
                                <div class="mini-histogram-container" id="distribution">
                                    <div>Distribution</div>
                                    <div class="mini-histogram-wrapper">
                                        <canvas id="histogram" width="480" height="58" aria-label="Distribution"></canvas>
                                    </div>
                                    <div id="histStatus"></div>
                                    <button id="expandHistogramBtn" class="expand-histogram-btn">Expand Histogram</button>
                                </div>
                            </div>
                            <div class="view-tabs" id="tabs">
                                <button class="view-tab" id="gridTab" hidden>Grid</button>
                                <button class="view-tab" id="tableTab">Table</button>
                                <button class="view-tab" id="imageTab">Image</button>
                            </div>
                            <div id="mode" class="view-mode-selector" role="group" aria-label="Complex component" hidden>
                                <button value="magnitude">Magnitude</button><button value="phase">Phase</button>
                                <button value="real">Real</button><button value="imag">Imaginary</button>
                            </div>
                            <section id="dimensions" class="tensor-controls" hidden>
                                <div class="row">
                                    <label>Rows <select id="rowAxis"></select></label>
                                    <button id="swap" title="Swap row and column axes">⇄</button>
                                    <label>Cols <select id="colAxis"></select></label>
                                </div>
                                <div id="slices"></div>
                                <div class="row" id="cine">
                                    <button id="play">▶ Play</button>
                                    <select id="playAxis" aria-label="Playback dimension"></select>
                                    <select id="fps" aria-label="Speed"><option value="2">2 fps</option><option value="6" selected>6 fps</option><option value="12">12 fps</option><option value="24">24 fps</option></select>
                                    <span class="hint">← → Step</span>
                                </div>
                            </section>
                            <div id="tools" hidden>
                                <div class="view-mode-selector">
                                    <label for="colormapSelect">Colormap: </label><select id="colormapSelect"></select>
                                </div>
                                <div class="image-toolbar" id="imageTools">
                                    <div class="toolbar-group">
                                        <button class="toolbar-btn" id="canvasZoomOut" title="Zoom out">-</button>
                                        <button class="toolbar-text" id="canvasZoomReset" title="Fit to window">100%</button>
                                        <button class="toolbar-btn" id="canvasZoomIn" title="Zoom in">+</button>
                                        <button class="toolbar-btn" id="actual" title="Actual size">1:1</button>
                                    </div>
                                    <div class="toolbar-divider"></div>
                                    <div class="toolbar-group">
                                        <label for="windowLevel">Window</label>
                                        <input type="range" id="windowLevel" min="0" max="1000" value="500">
                                        <span class="toolbar-value" id="windowLevelValue">50%</span>
                                    </div>
                                    <div class="toolbar-group">
                                        <label for="windowWidth">Level</label>
                                        <input type="range" id="windowWidth" min="1" max="1000" value="1000">
                                        <span class="toolbar-value" id="windowWidthValue">100%</span>
                                    </div>
                                    <div class="toolbar-divider"></div>
                                    <div class="toolbar-group">
                                        <button class="toolbar-btn" id="rotateLeft" title="Rotate left">↺</button>
                                        <button class="toolbar-btn" id="rotateRight" title="Rotate right">↻</button>
                                        <button class="toolbar-btn" id="flipH" title="Flip horizontal">⇄</button>
                                        <button class="toolbar-btn" id="flipV" title="Flip vertical">⇅</button>
                                    </div>
                                    <div class="toolbar-divider"></div>
                                    <button class="toolbar-btn" id="roiBtn" title="ROI Selection" aria-label="ROI Selection">⬚</button>
                                    <div class="toolbar-divider"></div>
                                    <button class="toolbar-btn" id="valueSearchBtn" title="Search values" aria-label="Search values">🔍</button>
                                </div>
                            </div>
                            <div class="row extra">
                                <button id="more" aria-expanded="false" aria-controls="advanced">▸ Analysis</button>
                                <span id="scope" class="hint grow"></span>
                                <button id="find" title="Search values">🔍</button>
                            </div>
                            <div class="row extra" id="advanced" hidden>
                                <button id="axesBtn" aria-controls="dimensions" aria-expanded="false">Axes</button>
                                <select id="transform" aria-label="Centered transform">
                                    <option value="none" data-zh="原始平面">Original</option>
                                    <option value="fft" data-zh="中心化 FFT">FFT · centered</option>
                                    <option value="ifft" data-zh="中心化 IFFT">IFFT · centered</option>
                                </select>
                                <button id="log" title="ln(1 + |value|)">log1p |x|</button>
                                <button id="lineBtn" title="Drag a line" data-zh="线剖面">Profile</button>
                                <button id="lock" title="Keep numerical window across frames" data-zh="锁定">Lock</button>
                                <button id="auto" data-zh="自动">Auto</button>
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
                                <div id="image" class="image-viewer">
                                    <div id="viewer"><div id="bitmap"><div id="plane">
                                        <canvas id="imageCanvas" class="image-canvas" role="img" aria-label="Matrix visualization"></canvas>
                                        <canvas id="overlay" aria-hidden="true"></canvas>
                                    </div></div></div>
                                    <div id="legend">
                                        <canvas id="colorbar" class="colorbar-canvas" width="1" height="256"></canvas>
                                        <div class="colorbar-labels"><span id="high"></span><span id="mid"></span><span id="low"></span></div>
                                    </div>
                                </div>
                                <div id="vector" hidden></div>
                                <div id="table" hidden></div>
                                <div id="chart" hidden></div>
                                <div class="row extra" id="readout"><output id="cursor" class="grow"></output><button id="copy" data-zh="复制">Copy</button></div>
                                <div id="measurement" hidden></div>
                            </div>
                        </section>
                        <div id="whole" hidden><button id="wholeBtn" data-zh="统计整个原始变量">Scan original variable</button><pre id="wholeStats"></pre></div>
                        <details id="source"><summary data-zh="变量元数据">Variable metadata</summary><pre id="metadata"></pre></details>
                    </div>
                </section>
            </main>
        </div>
    </div>

    <dialog class="settings-panel" id="settings" aria-label="Settings">
        <div class="settings-header">
            <span class="settings-title">Settings</span>
            <button class="icon-button" id="closeSettingsBtn">✕</button>
        </div>
        <div class="settings-content">
            <div class="settings-section">
                <div class="settings-section-title">Version</div>
                <div class="version-info">
                    <div class="version-icon">📦</div>
                    <div class="version-number" id="version"></div>
                    <div class="version-label">MatrixSpy</div>
                    <a href="#" class="github-link" id="githubLink">
                        <svg class="github-icon" viewBox="0 0 24 24" fill="currentColor" width="20" height="20">
                            <path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z"/>
                        </svg>
                        <span class="github-text">View on GitHub</span>
                    </a>
                </div>
            </div>
            <div class="settings-section">
                <div class="settings-section-title">Theme</div>
                <div class="theme-options">
                    <button class="theme-option" id="themeLight" data-theme="light">
                        <span class="theme-icon">☀️</span>
                        <span class="theme-name">Light</span>
                    </button>
                    <button class="theme-option active" id="themeDark" data-theme="dark">
                        <span class="theme-icon">🌙</span>
                        <span class="theme-name">Dark</span>
                    </button>
                    <button class="theme-option" id="themeAuto" data-theme="auto">
                        <span class="theme-icon">🖥️</span>
                        <span class="theme-name">Auto</span>
                    </button>
                </div>
            </div>
        </div>
        <div class="settings-footer">
            <div class="support-section">
                <div class="support-title">Support MatrixSpy</div>
                <a href="#" class="support-btn" id="starLink">
                    <span class="support-icon">⭐</span>
                    <span>Star on GitHub</span>
                </a>
                <a href="#" class="support-btn" id="feedbackLink">
                    <span class="support-icon">💬</span>
                    <span>Feedback & Issues</span>
                </a>
                <a href="#" class="support-btn" id="contactLink">
                    <span class="support-icon">📧</span>
                    <span>Contact Me</span>
                </a>
                <div class="support-divider"></div>
                <div class="support-note">
                    Your support helps keep MatrixSpy free and actively maintained. Thank you!
                </div>
            </div>
        </div>
    </dialog>
<dialog id="histDialog"><div class="row"><strong class="grow" data-zh="分布">Distribution</strong>
<select id="bins" aria-label="Bins"><option>32</option><option selected>64</option><option>128</option><option>256</option></select>
<label><input type="checkbox" id="logY">log Y</label><button id="histClose" title="Close">×</button></div>
<canvas width="1000" height="400" id="fullHistogram"></canvas><p id="binValue"></p></dialog>
<div id="context" hidden></div>
<script nonce="${nonce}">${getJs(version)}</script>
</body></html>`;
}
