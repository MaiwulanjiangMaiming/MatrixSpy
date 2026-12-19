export const EXTENSION_ID = 'matrixspy';
export const VIEW_ID = 'matrixspyVariables';
export const CUSTOM_EDITOR_VIEW_TYPE = 'matrixspy.matFile';

export const COMMANDS = {
    OPEN_FILE: 'matrixspy.openFile',
    EXPORT: 'matrixspy.export',
    GENERATE_CODE: 'matrixspy.generateCode',
    REFRESH_VARIABLES: 'matrixspy.refreshVariables',
    SHOW_VARIABLE: 'matrixspy.showVariable',
    INSTALL_DEPS: 'matrixspy.installDeps',
    TEST_ENVIRONMENT: 'matrixspy.testEnvironment',
    SHOW_SETUP_WIZARD: 'matrixspy.showSetupWizard',
    SHOW_WELCOME: 'matrixspy.showWelcome',
    RESET_WELCOME: 'matrixspy.resetWelcome',
    COMPARE_FILES: 'matrixspy.compareFiles',
    OPEN_RECENT: 'matrixspy.openRecent',
    COPY_SUMMARY: 'matrixspy.copySummary',
    RENAME_VARIABLE: 'matrixspy.renameVariable',
    ADD_VARIABLE: 'matrixspy.addVariable',
    DELETE_VARIABLE: 'matrixspy.deleteVariable'
} as const;

export const CONFIG_KEYS = {
    PYTHON_PATH: 'pythonPath',
    MAX_FILE_SIZE_MB: 'maxFileSizeMB',
    CUSTOM_COLORMAPS: 'customColormaps'
} as const;

export const PYTHON_SCRIPT = 'high_perf_parser.py';
export const PYTHON_TIMEOUT = 60000;

export const DATA_TYPES = {
    NDARRAY: 'ndarray',
    STRUCT: 'struct',
    COMPLEX: 'complex',
    SCALAR: 'scalar',
    STRING: 'string',
    SLICE: 'slice',
    ERROR: 'error'
} as const;

export const VIEW_MODES = {
    IMAGE: 'image',
    TABLE: 'table'
} as const;

export const COMPLEX_VIEW_MODES = {
    MAGNITUDE: 'magnitude',
    PHASE: 'phase',
    REAL: 'real',
    IMAG: 'imag'
} as const;
