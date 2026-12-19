export function getCss(): string {
    return `
* {box-sizing:border-box}
[hidden] {display:none!important}
body {
    --bg:var(--vscode-editor-background,#111821);
    --panel:var(--vscode-sideBar-background,#17202c);
    --fg:var(--vscode-foreground,#e4edf6);
    --muted:var(--vscode-descriptionForeground,#a4b4c7);
    --line:var(--vscode-panel-border,#334458);
    --accent:var(--vscode-textLink-foreground,#78ccff);
    --hot:var(--vscode-button-background,#126597);
    --onhot:var(--vscode-button-foreground,white);
    --hover:color-mix(in srgb,var(--fg) 8%,transparent);
    --tint:color-mix(in srgb,var(--accent) 14%,transparent);
    --mono:var(--vscode-editor-font-family,ui-monospace,monospace);
    --error:var(--vscode-errorForeground,#f47881);
    color-scheme:dark;
    margin:0;height:100vh;display:flex;flex-direction:column;overflow:hidden;
    background:var(--bg);color:var(--fg);
    font:13px/1.5 var(--vscode-font-family,-apple-system,BlinkMacSystemFont,sans-serif);
    font-variant-numeric:tabular-nums;
}
body.vscode-light {color-scheme:light}
body[data-theme="dark"] {color-scheme:dark;--bg:#101720;--panel:#161f2b;--line:#314051;--fg:#e3ebf4;--muted:#a9bacd;--accent:#86ceff;--hot:#1372ac;--onhot:white;--error:#ff97a3}
body[data-theme="light"] {color-scheme:light;--bg:#fff;--panel:#f5f7fa;--line:#d6dde6;--fg:#162539;--muted:#516276;--accent:#066dc3;--hot:#0963a7;--onhot:white;--error:#af2515}
button,input,select {font:inherit;color:inherit;min-width:0;max-width:100%;border:1px solid var(--line);border-radius:5px;background:var(--bg);padding:4px 8px;line-height:18px}
button,select,summary,input[type=range] {cursor:pointer}
button {white-space:nowrap;display:inline-flex;align-items:center;justify-content:center;min-height:28px}
button:not(:disabled):hover,summary:hover {background:var(--hover)}
button:disabled {cursor:default;opacity:.5}
button.primary,button.primary:hover {background:var(--hot);color:var(--onhot);border-color:transparent;font-weight:600;padding-inline:14px}
button.primary:not(:disabled):hover {filter:brightness(1.12)}
button[aria-pressed=true],button.selected,.treeRow.selected {color:var(--accent);border-color:color-mix(in srgb,var(--accent) 60%,transparent);background:var(--tint)}
button:focus-visible,input:focus-visible,summary:focus-visible,select:focus-visible {outline:2px solid var(--accent);outline-offset:1px}
input[type=range] {margin:0;padding:0;flex:1;width:78px;accent-color:var(--hot)}
input[type=number] {font-family:var(--mono);font-size:12px}
label {display:flex;gap:6px;align-items:center;font-size:12px}
.index {width:82px}
.seg {display:inline-flex;flex-wrap:wrap;gap:0}
.seg button {border-radius:0}
.seg button:first-child {border-radius:5px 0 0 5px}
.seg button:last-child {border-radius:0 5px 5px 0}
.seg button+button {margin-left:-1px}
.seg button[aria-pressed=true] {position:relative;z-index:1}
.row,header,.brand {display:flex;align-items:center;gap:7px;flex-wrap:wrap;min-width:0}
.grow {flex:1;min-width:0}
h1,h2,p {margin:0}
h1 {font-size:19px;letter-spacing:-.025em;font-weight:580;overflow-wrap:anywhere}
h2 {font-size:16px}
pre,#cursor,#size,#type,#fileInfo,#breadcrumb,.data-table,.cell,.metric b,#legend,#histStatus,#binValue {font-family:var(--mono);font-size:12px}
pre,#cursor,#notice,#frameStatus,#measurement,#metadata,#details {white-space:pre-wrap;overflow-wrap:anywhere}
small,.hint,#type,#size,#fileInfo,#breadcrumb,#scope,#legend,#histStatus,#binValue,.metric span,#region {font-size:12px;color:var(--muted)}
.error,#frameStatus.error {color:var(--error)}
header {min-height:46px;border-bottom:1px solid var(--line);padding:7px 14px;gap:12px;flex-wrap:nowrap}
.brand {letter-spacing:-.01em;flex-wrap:nowrap}
svg {color:var(--accent)}
#sidebarToggle,#settingsBtn {background:transparent;font-size:16px;padding-inline:6px;border-color:transparent}
#sidebarToggle:hover,#settingsBtn:hover {background:var(--hover)}
#fileInfo {flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
#layout {display:flex;flex:1;min-height:0;position:relative}
#sidebar {display:flex;flex-flow:column;flex:0 0 clamp(198px,21vw,300px);background:var(--panel);border-right:1px solid var(--line);min-height:0;padding:14px 10px 0;gap:10px}
#sidebar .row {padding-inline:5px;justify-content:space-between}
.badge {background:var(--hover);border-radius:4px;padding-inline:6px;color:var(--muted)}
#sidebarContent {overflow:auto;flex:1;min-height:0;padding-bottom:8px}
.treeRow {display:flex;border-radius:5px;align-items:center;padding-inline-end:5px;font-family:var(--mono)}
.treeRow:hover {background:var(--hover)}
.treeRow button,#breadcrumb button {background:none;border:0;justify-content:flex-start;font-size:12px}
.treeRow .fold {width:18px;flex:none;padding:0;justify-content:center}
.treeRow .leaf {padding:5px 1px;flex:1;gap:4px}
.treeRow .leaf span {text-align:left;flex:1;text-overflow:ellipsis;white-space:nowrap;overflow:hidden}
.treeRow small {font-size:11px;max-width:46%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.spark {width:38px;height:16px}
#breadcrumb button {color:var(--accent);padding:0 4px}
#breadcrumb:empty,#details:empty,#histStatus:empty {display:none}
main {flex:1;min-width:0;overflow:auto;overscroll-behavior:contain;padding:16px clamp(12px,2.1vw,28px) 40px}
#notice {max-width:510px;margin:12vh auto;text-align:center}
progress {width:min(100%,320px);margin:18px auto;accent-color:var(--hot)}
#preview {max-width:1680px;margin:auto}
#dimensions,#search,#region,#frameStatus,#details,#measurement,details {border-radius:6px;border:1px solid var(--line);background:var(--panel);margin-top:12px;padding:10px}
#details button {max-width:100%;overflow:hidden;text-overflow:ellipsis;margin:2px}
#dimensions .row+.row,#cine {margin-top:8px}
.slice {display:flex;align-items:center;gap:8px;min-width:0;margin-top:7px}
.slice input[type=range] {min-width:30px}
.slice strong {font-size:12px}
.controls {margin:12px 0 0;border-block:1px solid var(--line);padding:9px 0}
#imageTools .row {margin-block:9px}
.levels label {min-width:100px}
#viewer {overflow:auto;position:relative;background:#090d12;border:1px solid var(--line);border-radius:6px;max-height:max(300px,68vh)}
#bitmap {position:relative;margin:auto}
#plane {position:absolute;transform-origin:center;touch-action:none;cursor:crosshair}
#imageCanvas,#overlay {position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated}
#overlay {pointer-events:none}
#colorbar {height:9px;flex:1;min-width:0;border:1px solid var(--line)}
#legend {margin-block:6px}
#readout {padding:8px 0 10px;border-bottom:1px solid var(--line)}
#cursor {line-height:1.6}
#stats {display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(116px,100%),1fr));margin:8px 0 14px}
.metric {padding-left:8px;border-left:2px solid var(--line);overflow:hidden}
.metric b,.metric span {display:block;text-overflow:ellipsis;overflow:hidden;white-space:nowrap}
.statsTitle {margin-top:14px}
#histogram,#fullHistogram,.profile {width:100%;display:block;background:var(--panel);border-radius:5px;cursor:crosshair}
#histogram {height:60px}
#fullHistogram {height:clamp(160px,42vh,360px);margin-block:12px}
.profile {height:clamp(145px,30vh,330px);margin-top:8px}
#histStatus,#binValue {padding:5px 0}
#vsResults {overflow:auto;max-height:132px;margin-top:8px}
#vsResults button {margin:2px;font:12px var(--mono)}
#table .row {padding:8px 0}
.scroller {overflow:auto;max-height:56vh;position:relative}
.data-table {border-collapse:separate;border-spacing:0;width:100%;text-align:right}
.data-table th,.data-table td {border-right:1px solid var(--line);border-bottom:1px solid var(--line);padding:6px 10px;white-space:nowrap;height:32px}
.data-table td.spacer {padding:0;border:0;cursor:default}
.data-table th {position:sticky;background:var(--panel);color:var(--muted);font-weight:500;left:0;z-index:1}
.data-table thead th {top:0;z-index:2}
.data-table thead th:first-child {z-index:3}
.data-table td {cursor:crosshair}
.data-table td:hover,.data-table td.hit {background:var(--tint);color:var(--accent)}
.data-table td.marked {outline:2px solid var(--accent);outline-offset:-2px}
#context,dialog {color:var(--fg);background:var(--panel);border:1px solid var(--line);border-radius:8px;box-shadow:0 10px 32px #0004}
#context {z-index:5;position:fixed;padding:4px}
#context button {width:100%;display:block;border:0;text-align:left;background:transparent}
#context button:hover {background:var(--hover)}
dialog {width:min(450px,94vw);max-width:94vw;max-height:85vh;padding:16px}
#histDialog {width:min(800px,94vw)}
dialog::backdrop {background:#0006}
dialog>*+* {margin-top:14px}
#whole {margin-top:14px}
summary {font-weight:500}
#metadata {max-height:340px;overflow:auto}
@media(max-width:830px) {
    #sidebar {position:absolute;z-index:4;inset:0 auto 0 0;width:min(85%,290px);box-shadow:12px 0 30px #0003}
    main {padding:10px 12px 24px}
    header {padding-inline:8px;gap:7px}
    #viewer {max-height:56vh}
    .controls {gap:5px}
    #stats {grid-template-columns:repeat(auto-fit,minmax(min(96px,100%),1fr))}
}
@media(max-width:480px) {
    .brand {display:none}
    .grow:empty {display:none}
    .levels label {flex:1 1 calc(50% - 8px)}
    .slice .index {width:60px}
    .index {width:68px}
    #readout output {flex-basis:100%}
    #dimensions,#region,#search {padding:7px}
    .controls select {padding-inline:3px}
}
`;
}
