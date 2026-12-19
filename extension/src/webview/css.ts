export function getCss(): string {
    return `
* { box-sizing: border-box; margin: 0; padding: 0; }
body {
    font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', Roboto, sans-serif;
    background: var(--vscode-editor-background);
    color: var(--vscode-editor-foreground);
    height: 100vh;
    overflow: hidden;
    transition: background 0.4s cubic-bezier(0.4, 0, 0.2, 1), color 0.4s cubic-bezier(0.4, 0, 0.2, 1);
}
.main-content,
.main-content * {
    user-select: text;
    -webkit-user-select: text;
}
.image-canvas,
.toolbar-btn,
.sidebar-tree-item {
    user-select: none;
    -webkit-user-select: none;
}
.app {
    display: flex;
    flex-direction: row;
    height: 100vh;
}
.header {
    background: var(--vscode-sideBar-background);
    padding: 12px 20px;
    border-bottom: 1px solid var(--vscode-panel-border);
    display: flex;
    justify-content: space-between;
    align-items: center;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
    transition: background 0.4s cubic-bezier(0.4, 0, 0.2, 1), border-color 0.4s cubic-bezier(0.4, 0, 0.2, 1);
}
.header-left {
    display: flex;
    align-items: center;
    gap: 12px;
}
.header h1 {
    font-size: 15px;
    font-weight: 600;
    color: var(--vscode-textLink-foreground);
    letter-spacing: -0.3px;
}
.header-right {
    display: flex;
    align-items: center;
    gap: 8px;
}
.file-info {
    font-size: 12px;
    color: var(--vscode-descriptionForeground);
}
.icon-button {
    width: 32px;
    height: 32px;
    border-radius: 6px;
    border: none;
    background: transparent;
    color: var(--vscode-editor-foreground);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 16px;
    transition: all 0.2s ease;
}
.icon-button:hover {
    background: var(--vscode-list-hoverBackground);
}
.content {
    flex: 1;
    padding: 24px;
    overflow: auto;
}
.success {
    text-align: center;
    padding: 60px 20px;
}
.success-icon {
    font-size: 48px;
    margin-bottom: 16px;
}
.success h2 {
    color: var(--vscode-testing-iconPassed);
    margin-bottom: 12px;
    font-size: 20px;
    font-weight: 600;
    letter-spacing: -0.5px;
}
.success p {
    color: var(--vscode-descriptionForeground);
    margin: 6px 0;
    font-size: 14px;
}
.success .highlight {
    color: var(--vscode-textLink-foreground);
    font-weight: 500;
}
.error {
    color: var(--vscode-errorForeground);
    padding: 24px;
    background: rgba(244, 135, 113, 0.1);
    border-radius: 12px;
    border: 1px solid var(--vscode-errorForeground);
    margin: 20px;
}
.error-hint {
    margin-top: 12px;
    padding: 12px;
    background: var(--vscode-textBlockQuote-background);
    border-radius: 8px;
    font-size: 13px;
    color: var(--vscode-descriptionForeground);
}
.error-hint code {
    background: var(--vscode-textCodeBlock-background);
    padding: 2px 6px;
    border-radius: 4px;
    font-family: monospace;
    font-size: 12px;
}
.variable-preview {
    margin-top: 24px;
    padding: 24px;
    background: var(--vscode-editor-inactiveSelectionBackground);
    border-radius: 16px;
    border: 1px solid var(--vscode-panel-border);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
    transition: background 0.4s cubic-bezier(0.4, 0, 0.2, 1), border-color 0.4s cubic-bezier(0.4, 0, 0.2, 1);
}
.preview-header {
    margin-bottom: 20px;
    padding-bottom: 16px;
    border-bottom: 1px solid var(--vscode-panel-border);
}
.preview-title {
    font-size: 22px;
    font-weight: 700;
    color: var(--vscode-editorWarning-foreground);
    letter-spacing: -0.5px;
}
.preview-meta {
    font-size: 13px;
    color: var(--vscode-descriptionForeground);
    margin-top: 8px;
}
.preview-content {
    font-family: 'SF Mono', 'Monaco', 'Consolas', monospace;
    font-size: 13px;
    background: var(--vscode-editor-background);
    padding: 20px;
    border-radius: 12px;
    overflow: auto;
    transition: background 0.4s cubic-bezier(0.4, 0, 0.2, 1);
    max-height: 650px;
    box-sizing: border-box;
    width: 100%;
}
.scalar-value {
    font-size: 48px;
    color: var(--vscode-testing-iconPassed);
    font-weight: 700;
    letter-spacing: -1px;
}
.complex-view {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 16px;
    margin-top: 20px;
}
.complex-part {
    padding: 20px;
    background: var(--vscode-list-hoverBackground);
    border-radius: 12px;
    text-align: center;
}
.complex-label {
    font-size: 12px;
    color: var(--vscode-descriptionForeground);
    margin-bottom: 8px;
    text-transform: uppercase;
    letter-spacing: 0.5px;
}
.complex-value {
    font-size: 28px;
    font-family: 'SF Mono', 'Monaco', 'Consolas', monospace;
    font-weight: 600;
}
.stats-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(clamp(100px, 15vw, 140px), 1fr));
    gap: 12px;
    margin-top: 20px;
}
.mini-histogram-container {
    margin-top: 12px;
    text-align: center;
}
.mini-histogram-wrapper {
    border-radius: 6px;
    background: var(--vscode-list-hoverBackground);
    overflow: hidden;
    max-width: 240px;
    margin: 0 auto;
}
.mini-histogram-svg {
    width: 100%;
    height: auto;
    display: block;
}
.stat-item {
    padding: 16px;
    background: var(--vscode-list-hoverBackground);
    border-radius: 12px;
    text-align: center;
    transition: transform 0.2s ease;
}
.stat-item:hover {
    transform: translateY(-2px);
}
.stat-label {
    font-size: 11px;
    color: var(--vscode-descriptionForeground);
    margin-bottom: 6px;
    text-transform: uppercase;
    letter-spacing: 0.5px;
}
.stat-value {
    font-size: 18px;
    font-family: 'SF Mono', 'Monaco', 'Consolas', monospace;
    color: var(--vscode-textLink-foreground);
    font-weight: 600;
}
.view-tabs {
    margin-top: 20px;
    margin-bottom: 20px;
    display: flex;
    gap: 8px;
    background: var(--vscode-list-hoverBackground);
    padding: 6px;
    border-radius: 10px;
    width: fit-content;
}
.view-tab {
    padding: 10px 20px;
    background: transparent;
    color: var(--vscode-editor-foreground);
    border: none;
    border-radius: 6px;
    cursor: pointer;
    font-size: 13px;
    font-weight: 500;
    transition: all 0.2s ease;
}
.view-tab.active {
    background: var(--vscode-button-background);
    color: white;
    box-shadow: 0 2px 8px rgba(14, 99, 156, 0.3);
}
.view-tab:hover:not(.active) {
    background: var(--vscode-sideBar-background);
}
.image-viewer {
    margin-top: 12px;
    background: var(--vscode-editor-background);
    padding: 24px;
    border-radius: 12px;
    text-align: center;
    overflow: auto;
    max-height: 600px;
    position: relative;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    gap: 4px;
}
.image-canvas {
    image-rendering: pixelated;
    background: var(--vscode-editor-background);
    border-radius: 8px;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
    cursor: crosshair;
    transition: width 0.15s ease, height 0.15s ease;
}
.colorbar-canvas {
    border-radius: 3px;
    border: 1px solid var(--vscode-panel-border, rgba(128,128,128,0.3));
    flex-shrink: 0;
}
.colorbar-labels {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    height: 100%;
    font-size: 10px;
    color: var(--vscode-descriptionForeground);
    font-family: monospace;
    padding: 0 6px;
    flex-shrink: 0;
    min-width: 60px;
}
.cbar-max, .cbar-mid, .cbar-min {
    white-space: nowrap;
}
.image-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    background: var(--vscode-editorWidget-background);
    padding: 10px 16px;
    border-radius: 10px;
    border: 1px solid var(--vscode-panel-border);
    margin-top: 12px;
}
.toolbar-group {
    display: flex;
    align-items: center;
    gap: 6px;
}
.toolbar-group label {
    font-size: 11px;
    font-weight: 600;
    color: var(--vscode-descriptionForeground);
    text-transform: uppercase;
    letter-spacing: 0.5px;
    margin-right: 4px;
}
.toolbar-btn {
    width: 32px;
    height: 32px;
    border: 1px solid var(--vscode-panel-border);
    border-radius: 6px;
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    font-size: 15px;
    font-weight: 600;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.15s ease;
    line-height: 1;
    padding: 0;
}
.toolbar-btn:hover {
    background: var(--vscode-button-secondaryHoverBackground);
    border-color: var(--vscode-focusBorder);
}
.toolbar-btn:active {
    transform: scale(0.95);
}
.toolbar-text {
    font-size: 13px;
    font-weight: 600;
    color: var(--vscode-editor-foreground);
    min-width: 44px;
    text-align: center;
    font-variant-numeric: tabular-nums;
}
.toolbar-value {
    font-size: 11px;
    color: var(--vscode-descriptionForeground);
    min-width: 32px;
    text-align: center;
    font-variant-numeric: tabular-nums;
}
.toolbar-divider {
    width: 1px;
    height: 24px;
    background: var(--vscode-panel-border);
}
.image-toolbar input[type="range"] {
    width: 80px;
    cursor: pointer;
}
.view-mode-selector {
    margin-bottom: 16px;
}
.view-mode-selector button {
    margin: 0 6px;
    padding: 10px 16px;
    background: var(--vscode-button-background);
    color: white;
    border: none;
    border-radius: 8px;
    cursor: pointer;
    font-size: 12px;
    font-weight: 500;
    transition: all 0.2s ease;
}
.view-mode-selector button:hover {
    background: var(--vscode-button-hoverBackground);
    transform: translateY(-1px);
}
.view-mode-selector button.active {
    background: var(--vscode-testing-iconPassed);
    box-shadow: 0 2px 8px rgba(78, 201, 176, 0.3);
}
.tensor-controls {
    margin-top: 20px;
    padding: 20px;
    background: var(--vscode-list-hoverBackground);
    border-radius: 12px;
}
.tensor-controls label {
    font-size: 12px;
    color: var(--vscode-descriptionForeground);
    margin-right: 12px;
    font-weight: 500;
}
.tensor-controls select,
.tensor-controls input[type="range"] {
    margin: 8px 10px;
    padding: 8px 12px;
    background: var(--vscode-editor-background);
    color: var(--vscode-editor-foreground);
    border: 1px solid var(--vscode-panel-border);
    border-radius: 6px;
    font-size: 13px;
}
.tensor-controls select {
    cursor: pointer;
}
.tensor-value {
    font-family: 'SF Mono', 'Monaco', 'Consolas', monospace;
    font-weight: 700;
    color: var(--vscode-testing-iconPassed);
    font-size: 16px;
}
.data-table {
    width: 100%;
    border-collapse: collapse;
    font-family: 'SF Mono', 'Monaco', 'Consolas', monospace;
    font-size: 11px;
    margin-top: 20px;
    table-layout: fixed;
}
.data-table th,
.data-table td {
    border: 1px solid var(--vscode-panel-border);
    padding: 6px 8px;
    text-align: right;
    word-wrap: break-word;
    overflow: hidden;
    text-overflow: ellipsis;
}
.data-table th {
    background: var(--vscode-sideBar-background);
    font-weight: 600;
    position: sticky;
    top: 0;
    z-index: 1;
}
.vector-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(clamp(70px, 10vw, 90px), 1fr));
    gap: 8px;
    margin-top: 20px;
}
.vector-item {
    padding: 10px;
    background: var(--vscode-list-hoverBackground);
    border-radius: 8px;
    font-family: 'SF Mono', 'Monaco', 'Consolas', monospace;
    font-size: 11px;
    text-align: center;
    transition: transform 0.15s ease, background 0.15s ease;
}
.vector-item:hover {
    transform: translateY(-2px);
    background: var(--vscode-sideBar-background);
}
.vector-index {
    font-size: 10px;
    color: var(--vscode-descriptionForeground);
    margin-bottom: 4px;
}
.struct-fields {
    margin-top: 20px;
}
.struct-field {
    padding: 16px;
    background: var(--vscode-list-hoverBackground);
    margin: 10px 0;
    border-radius: 12px;
    border-left: 4px solid var(--vscode-editorWarning-foreground);
    transition: transform 0.15s ease;
}
.struct-field:hover {
    transform: translateX(4px);
}
.struct-field-name {
    font-weight: 700;
    color: var(--vscode-editorWarning-foreground);
    margin-bottom: 6px;
    font-size: 15px;
}
.struct-field-meta {
    font-size: 12px;
    color: var(--vscode-descriptionForeground);
    margin-bottom: 10px;
}
.struct-field-value {
    font-family: 'SF Mono', 'Monaco', 'Consolas', monospace;
    font-size: 13px;
    background: var(--vscode-editor-background);
    padding: 12px;
    border-radius: 8px;
}
.load-more-btn {
    padding: 12px 24px;
    background: var(--vscode-button-background);
    color: white;
    border: none;
    border-radius: 10px;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.2s ease;
    box-shadow: 0 2px 8px rgba(14, 99, 156, 0.3);
}
.load-more-btn:hover {
    background: var(--vscode-button-hoverBackground);
    transform: translateY(-2px);
    box-shadow: 0 4px 12px rgba(14, 99, 156, 0.4);
}
.load-more-btn:active {
    transform: translateY(0);
}
.settings-panel {
    position: fixed;
    top: 0;
    right: 0;
    width: 360px;
    height: 100vh;
    background: var(--vscode-sideBar-background);
    border-left: 1px solid var(--vscode-panel-border);
    box-shadow: -4px 0 20px rgba(0, 0, 0, 0.2);
    transform: translateX(100%);
    transition: transform 0.3s cubic-bezier(0.4, 0, 0.2, 1), background 0.4s cubic-bezier(0.4, 0, 0.2, 1), border-color 0.4s cubic-bezier(0.4, 0, 0.2, 1);
    z-index: 1000;
    display: flex;
    flex-direction: column;
}
.settings-panel.open {
    transform: translateX(0);
}
.settings-header {
    padding: 20px;
    border-bottom: 1px solid var(--vscode-panel-border);
    display: flex;
    justify-content: space-between;
    align-items: center;
}
.settings-title {
    font-size: 18px;
    font-weight: 700;
}
.settings-content {
    flex: 1;
    padding: 24px;
    overflow: auto;
}
.settings-section {
    margin-bottom: 32px;
}
.settings-section-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--vscode-descriptionForeground);
    text-transform: uppercase;
    letter-spacing: 0.8px;
    margin-bottom: 16px;
}
.theme-options {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 12px;
}
.theme-option {
    padding: 16px;
    background: var(--vscode-list-hoverBackground);
    border: 2px solid transparent;
    border-radius: 12px;
    cursor: pointer;
    text-align: center;
    transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
    position: relative;
    overflow: hidden;
}
.theme-option:hover {
    background: var(--vscode-sideBar-background);
    transform: translateY(-2px);
    box-shadow: 0 4px 12px rgba(0,0,0,0.15);
}
.theme-option:active {
    transform: translateY(0) scale(0.97);
    box-shadow: none;
}
.theme-option.active {
    border-color: var(--vscode-button-background);
    background: var(--vscode-editor-background);
    box-shadow: 0 0 0 1px var(--vscode-button-background), 0 2px 8px rgba(0,0,0,0.1);
}
.theme-option.active .theme-icon {
    animation: themeIconPop 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.theme-icon {
    font-size: 28px;
    margin-bottom: 8px;
    transition: transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.theme-option:hover .theme-icon {
    transform: scale(1.15);
}
.theme-name {
    font-size: 13px;
    font-weight: 500;
    transition: color 0.3s ease;
}
@keyframes themeIconPop {
    0% { transform: scale(0.5); opacity: 0.3; }
    60% { transform: scale(1.2); }
    100% { transform: scale(1); opacity: 1; }
}
.version-info {
    padding: 20px;
    background: var(--vscode-list-hoverBackground);
    border-radius: 12px;
    text-align: center;
}
.version-icon {
    font-size: 40px;
    margin-bottom: 12px;
}
.version-number {
    font-size: 24px;
    font-weight: 700;
    color: var(--vscode-textLink-foreground);
    margin-bottom: 4px;
}
.version-label {
    font-size: 12px;
    color: var(--vscode-descriptionForeground);
}
.github-link {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 14px;
    background: var(--vscode-list-hoverBackground);
    border-radius: 10px;
    text-decoration: none;
    color: var(--vscode-editor-foreground);
    transition: all 0.2s ease;
    margin-top: 12px;
}
.github-link:hover {
    background: var(--vscode-button-background);
    color: white;
}
.github-icon {
    font-size: 20px;
}
.github-text {
    font-size: 14px;
    font-weight: 500;
}
.settings-footer {
    padding: 20px;
    border-top: 1px solid var(--vscode-panel-border);
    flex-shrink: 0;
}
.support-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
}
.support-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--vscode-descriptionForeground);
    text-transform: uppercase;
    letter-spacing: 0.8px;
    margin-bottom: 4px;
}
.support-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 10px 14px;
    border-radius: 8px;
    border: 1px solid var(--vscode-panel-border);
    background: var(--vscode-list-hoverBackground);
    color: var(--vscode-editor-foreground);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    text-decoration: none;
    transition: all 0.2s ease;
}
.support-btn:hover {
    background: var(--vscode-button-background);
    color: white;
    border-color: var(--vscode-button-background);
}
.support-btn .support-icon {
    font-size: 16px;
}
.support-divider {
    height: 1px;
    background: var(--vscode-panel-border);
    margin: 12px 0;
}
.support-note {
    font-size: 11px;
    color: var(--vscode-descriptionForeground);
    text-align: center;
    line-height: 1.5;
}
.sidebar {
    width: 280px;
    background: var(--vscode-sideBar-background);
    border-right: 1px solid var(--vscode-panel-border);
    display: flex;
    flex-direction: column;
    transition: width 0.3s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.3s ease, background 0.4s cubic-bezier(0.4, 0, 0.2, 1), border-color 0.4s cubic-bezier(0.4, 0, 0.2, 1);
    flex-shrink: 0;
    overflow: hidden;
}
.sidebar.collapsed {
    width: 0;
    opacity: 0;
}
.sidebar.collapsed .sidebar-header,
.sidebar.collapsed .sidebar-content {
    opacity: 0;
    pointer-events: none;
}
.sidebar-header {
    padding: 12px 20px;
    border-bottom: 1px solid var(--vscode-panel-border);
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-shrink: 0;
    min-height: 57px;
}
.sidebar-title {
    font-size: 14px;
    font-weight: 700;
    color: var(--vscode-descriptionForeground);
    text-transform: uppercase;
    letter-spacing: 0.8px;
}
.sidebar-toggle {
    width: 28px;
    height: 28px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border: none;
    color: var(--vscode-descriptionForeground);
    cursor: pointer;
    border-radius: 6px;
    transition: all 0.2s ease;
}
.sidebar-toggle:hover {
    background: var(--vscode-list-hoverBackground);
    color: var(--vscode-editor-foreground);
}
.sidebar-search {
    padding: 8px 12px;
    border-bottom: 1px solid var(--vscode-panel-border);
    flex-shrink: 0;
}
.sidebar-search input {
    width: 100%;
    padding: 6px 10px;
    border: 1px solid var(--vscode-panel-border);
    border-radius: 6px;
    background: var(--vscode-input-background);
    color: var(--vscode-input-foreground);
    font-size: 13px;
    outline: none;
    transition: border-color 0.2s ease;
}
.sidebar-search input:focus {
    border-color: var(--vscode-focusBorder);
}
.sidebar-search input::placeholder {
    color: var(--vscode-input-placeholderForeground);
}
.sidebar-content {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 12px 0;
}
.sidebar-tree-item {
    padding: 8px 12px;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 6px;
    transition: all 0.15s ease;
    border-left: 3px solid transparent;
    position: relative;
}
.sidebar-tree-item:hover {
    background: var(--vscode-list-hoverBackground);
}
.sidebar-tree-item.active {
    background: var(--vscode-editor-background);
    border-left-color: var(--vscode-button-background);
}
.sidebar-tree-toggle {
    width: 16px;
    height: 16px;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    color: var(--vscode-descriptionForeground);
    font-size: 10px;
    transition: transform 0.2s ease;
    flex-shrink: 0;
}
.sidebar-tree-toggle.expanded {
    transform: rotate(90deg);
}
.sidebar-tree-toggle:hover {
    color: var(--vscode-editor-foreground);
}
.sidebar-tree-toggle.empty {
    visibility: hidden;
}
.sidebar-tree-icon {
    font-size: 14px;
    width: 18px;
    text-align: center;
    flex-shrink: 0;
}
.sidebar-tree-name {
    flex: 1;
    font-size: 13px;
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
}
.sidebar-tree-name mark {
    background: var(--vscode-editor-findMatchHighlightBackground);
    color: var(--vscode-editor-foreground);
    border-radius: 2px;
    padding: 0 1px;
}
.sidebar-tree-type {
    font-size: 10px;
    color: var(--vscode-descriptionForeground);
    font-family: 'SF Mono', 'Monaco', 'Consolas', monospace;
    flex-shrink: 0;
    opacity: 0.7;
}
.sidebar-tree-children {
    display: none;
    padding-left: 16px;
}
.sidebar-tree-children.expanded {
    display: block;
}
.sidebar-tree-shape {
    font-size: 10px;
    color: var(--vscode-textLink-foreground);
    opacity: 0.6;
}
.main-wrapper {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
}
.header-toggle {
    display: none;
    margin-right: 12px;
}
.header-toggle.visible {
    display: flex;
}
.expand-histogram-btn {
    margin-top: 6px;
    width: 100%;
    padding: 4px 0;
    background: var(--vscode-button-secondaryBackground);
    color: var(--vscode-button-secondaryForeground);
    border: none;
    border-radius: 3px;
    cursor: pointer;
    font-size: 11px;
    transition: opacity 0.15s;
}
.expand-histogram-btn:hover {
    opacity: 0.85;
}
body.theme-light {
    --vscode-editor-background: #ffffff !important;
    --vscode-sideBar-background: #f3f3f3 !important;
    --vscode-editor-foreground: #1e1e1e !important;
    --vscode-descriptionForeground: #616161 !important;
    --vscode-panel-border: #e0e0e0 !important;
    --vscode-list-hoverBackground: rgba(0,0,0,0.06) !important;
    --vscode-textLink-foreground: #0066b8 !important;
    --vscode-editor-inactiveSelectionBackground: rgba(0,0,0,0.04) !important;
    --vscode-editorWidget-background: #f3f3f3 !important;
    --vscode-input-background: #ffffff !important;
    --vscode-input-foreground: #1e1e1e !important;
    --vscode-button-background: #0078d4 !important;
    --vscode-button-secondaryBackground: rgba(0,0,0,0.08) !important;
    --vscode-button-secondaryForeground: #1e1e1e !important;
    --vscode-focusBorder: #0078d4 !important;
    --vscode-editorWarning-foreground: #895503 !important;
    --vscode-testing-iconPassed: #388a34 !important;
    --vscode-errorForeground: #d32f2f !important;
    --vscode-breadcrumbBackground: #f3f3f3 !important;
}
body.theme-dark {
    --vscode-editor-background: #1e1e1e !important;
    --vscode-sideBar-background: #252526 !important;
    --vscode-editor-foreground: #cccccc !important;
    --vscode-descriptionForeground: #888888 !important;
    --vscode-panel-border: #3c3c3c !important;
    --vscode-list-hoverBackground: rgba(255,255,255,0.06) !important;
    --vscode-textLink-foreground: #3794ff !important;
    --vscode-editor-inactiveSelectionBackground: rgba(255,255,255,0.04) !important;
    --vscode-editorWidget-background: #252526 !important;
    --vscode-input-background: #3c3c3c !important;
    --vscode-input-foreground: #cccccc !important;
    --vscode-button-background: #0e639c !important;
    --vscode-button-secondaryBackground: rgba(255,255,255,0.1) !important;
    --vscode-button-secondaryForeground: #cccccc !important;
    --vscode-focusBorder: #0078d4 !important;
    --vscode-editorWarning-foreground: #cca700 !important;
    --vscode-testing-iconPassed: #4ec9b0 !important;
    --vscode-errorForeground: #f48771 !important;
    --vscode-breadcrumbBackground: #252526 !important;
}

/* Bind the 2.0 controls to the classic preview without changing the VS Code theme. */
[hidden], .settings-panel:not([open]), :is(#details,#percentiles,#breadcrumb,#wholeStats):empty {display:none!important}
body {
    --line:var(--vscode-panel-border,#7776);
    --muted:var(--vscode-descriptionForeground,#999);
    --accent:var(--vscode-textLink-foreground,#3794ff);
    --panel:var(--vscode-sideBar-background,#252526);
    --bg:var(--vscode-editor-background,#1e1e1e);
    --fg:var(--vscode-editor-foreground,#ccc);
    --hover:var(--vscode-list-hoverBackground,#8882);
    --mono:'SF Mono',Monaco,Consolas,monospace;
    --tint:color-mix(in srgb,var(--accent) 14%,transparent);
}
button,input,select {min-width:0;max-width:100%}
button,select,summary {cursor:pointer}
button:disabled {cursor:default;opacity:.55}
button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible {
    outline:2px solid var(--vscode-focusBorder,var(--accent));outline-offset:1px
}
button:where(:not([class])),#context button,.row :is(input:not([type=range]),select),#dimensions input[type=number] {
    color:var(--fg);background:var(--hover);border:1px solid var(--line);border-radius:6px;
    font:12px/18px -apple-system,BlinkMacSystemFont,sans-serif;padding:4px 8px
}
button:not([class]):hover {background:var(--tint)}
button[aria-pressed=true]:not(.theme-option):not(.view-tab):not(.active),.row .primary {
    color:var(--vscode-button-foreground,white);background:var(--vscode-button-background,#0e639c)
}
.header-left,.header-right {min-width:0}
.header-left {flex-shrink:0}
.file-info {overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.icon-button {flex:none}
.sidebar-tree-item {padding-left:calc(12px + var(--indent,0px))}
.sidebar-tree-item button {background:none;border:0;color:inherit;font-family:inherit}
.sidebar-tree-item .sidebar-tree-toggle {color:var(--muted)}
.sidebar-tree-item .leaf {display:flex;align-items:center;text-align:left;gap:6px;flex:1;overflow:hidden}
.sidebar-tree-type {max-width:45%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sidebar-tree-shape {width:60px;height:18px}

.sidebar-content>.load-more-btn {margin:10px}
#breadcrumb button {background:none;border:0;color:var(--accent);padding:3px}
#breadcrumb {margin-bottom:10px}
#name,#notice,#details,#cursor,pre,#measurement,#scope,#frameStatus {overflow-wrap:anywhere}
#size:not(:empty)::before {content:' · '}
pre,#cursor,#measurement,#frameStatus,#details {white-space:pre-wrap}
#notice progress {margin:16px auto;width:min(300px,100%)}
#notice.error h2,.error-text,#frameStatus.error {color:var(--vscode-errorForeground)}
#scope,.hint,#legend,#binValue,#cursor,#readout,#source {font-size:12px;color:var(--muted)}
#summary[aria-busy=true] {visibility:hidden}
.stats-extra {display:flex;flex-wrap:wrap;gap:4px 16px;margin-top:1px;font-size:12px;color:var(--muted)}
.stat-item {min-width:0}
.stat-value {overflow-wrap:anywhere}
.stat-value.long {font-size:14px;line-height:25px}
.mini-histogram-wrapper {margin-top:4px}
#histogram {display:block;width:100%;height:30px;cursor:zoom-in}
#histStatus {min-height:14px;font-size:10px;margin:2px auto 0;overflow-wrap:anywhere}

#expandHistogramBtn {margin-top:4px}
#tabs {max-width:100%;flex-wrap:wrap}
#mode {display:flex;flex-wrap:wrap;gap:6px 0}
.row,.slice {display:flex;align-items:center;gap:7px;flex-wrap:wrap;min-width:0}
.grow {flex:1;min-width:0}
.extra {margin:10px 0}
#advanced {padding:10px;border-radius:10px;background:var(--hover)}
#advanced button,#more,#find {white-space:nowrap}
#scope {overflow-wrap:anywhere}
#dimensions {margin:12px 0}
#dimensions label {margin-right:0}
#dimensions select {max-width:100%}
.slice {margin-top:8px;flex-wrap:nowrap}
.slice input[type=range] {width:0;flex:1}
#cine {margin-top:8px}
.index {width:80px}
#search,#region,#measurement {background:var(--hover);border-radius:10px;padding:10px;margin-block:10px}
#vsResults {max-height:140px;overflow:auto}
#vsResults button {margin:3px}
#frameStatus {padding-block:12px}
#canvasZoomReset {background:none;border:0}
.image-viewer {max-height:none;align-items:stretch;padding:20px 6px;overflow:visible}
#viewer {position:relative;overflow:auto;min-width:0;flex:1;max-height:min(600px,65vh)}
#bitmap {position:relative;margin:auto}
#plane {position:absolute;transform-origin:center;touch-action:none;cursor:crosshair}
#imageCanvas,#overlay {position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated}
#overlay {pointer-events:none}
#legend {display:flex;position:relative;gap:2px;align-self:stretch}
#colorbar {width:25px;height:100%;position:absolute;top:0;left:0}
#legend .colorbar-labels {margin-left:25px;line-height:1.3;max-width:100px;overflow-wrap:anywhere}
#readout {border-top:1px solid var(--line);padding-top:10px}
#fullHistogram,.profile {width:100%;display:block;background:var(--panel);border-radius:5px;cursor:crosshair}
#fullHistogram {height:clamp(160px,42vh,360px);margin-block:12px}
.profile {height:clamp(145px,30vh,330px);margin-top:8px}
#table .row {padding:8px 0}
.scroller {overflow:auto;max-height:56vh;position:relative}
.data-table {border-collapse:separate;border-spacing:0;table-layout:auto;margin-top:0}
.data-table th,.data-table td {height:32px;white-space:nowrap;border-width:0 1px 1px 0}
.data-table td.spacer {padding:0;border:0;cursor:default}
.data-table th {top:auto;left:0}
.data-table thead th {top:0;z-index:2}
.data-table thead th:first-child {z-index:3}
.data-table td {cursor:crosshair}
.data-table td:hover,.data-table td.hit {background:var(--tint);color:var(--accent)}
.data-table td.marked {outline:2px solid var(--accent);outline-offset:-2px}
#context,#histDialog {color:var(--fg);background:var(--panel);border:1px solid var(--line);border-radius:8px;box-shadow:0 10px 32px #0004}
#context {z-index:5;position:fixed;padding:4px}
#context button {width:100%;display:block;border:0;text-align:left;background:transparent}
#context button:hover {background:var(--hover)}
#histDialog {margin:auto;padding:16px;width:min(800px,94vw)}
dialog::backdrop {background:#0006}
#settings {inset:0 0 0 auto;margin:0;max-width:100vw;max-height:100vh;color:var(--fg);border:0;border-left:1px solid var(--line)}
#settings[open] {transform:translateX(0)}
.theme-option {font:inherit;color:inherit;min-width:0}
.theme-option span {display:block}
.settings-content {min-height:100px}
#whole,#wholeStats,#source {margin-top:14px}
#metadata {max-height:340px;overflow:auto}
#wholeStats,#metadata {margin-top:8px;font:12px/1.6 var(--mono)}
#details .struct-field {width:100%;text-align:left;border:0;border-left:4px solid var(--vscode-editorWarning-foreground);font-family:inherit;color:inherit}
.header {gap:12px}
.welcome-tip {margin-top:10px}
.header-right button {flex:none}
.vector-item {color:var(--fg);border:0;overflow-wrap:anywhere}
#advanced .view-tab {padding:5px 10px;border:1px solid var(--line)}
.vector-item.hit {background:var(--tint);color:var(--accent)}
#vector .load-more-btn {display:block;margin:16px auto 0}
#details .struct-field span {display:block;overflow-wrap:anywhere}
.complex-view {flex-wrap:wrap}
.complex-part {min-width:0}
.complex-part:first-child .complex-value {color:var(--accent)}
.complex-part:last-child .complex-value {color:var(--vscode-errorForeground)}
@media(max-width:640px) {
    .sidebar {position:absolute;inset:0 auto 0 0;z-index:4;width:min(85vw,280px);box-shadow:10px 0 25px #0003}
    .header {padding-inline:12px}
    .content {padding:14px}
    .variable-preview {margin-top:10px;padding:16px}
    .preview-content {padding:14px;max-height:none}
}
@media(max-width:520px) {
    .header-left,.header-right {gap:4px}
    .header-toggle {margin-right:0}
    .file-info {font-size:10px}
    .content {padding:8px}
    .variable-preview {margin-top:4px;padding:10px}
    .preview-content {padding:10px}
    .stat-item {padding:10px 5px}
    .stat-value {font-size:15px}
    .stats-grid {gap:8px;margin-top:10px;grid-template-columns:repeat(2,minmax(0,1fr))}
    .image-toolbar,.tensor-controls {padding:10px}
    .toolbar-divider {display:none}
    .image-viewer {padding:8px 0}
    #legend .colorbar-labels {margin-left:12px;max-width:63px;min-width:0;font-size:9px}
    #colorbar {width:12px}
    #readout output {flex-basis:100%}
    .slice .index {width:60px}
    .settings-content,.settings-footer {padding:12px}
}
@media(max-height:590px) {
    #settings {overflow:auto}
    .settings-content {flex:none;overflow:visible}
}
@media(prefers-reduced-motion:reduce) {
    * {transition:none!important;animation:none!important}
}
`;
}
