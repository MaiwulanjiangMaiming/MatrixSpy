export interface MatVariable {
    _type?: string;
    original_shape?: number[];
    matlab_class?: string;
    shape?: number[];
    dtype?: string;
    size?: number;
    data?: unknown;
    complex?: boolean;
    statistics?: MatStatistics | null;
    error?: string;
    real?: number | null;
    imag?: number | null;
    nnz?: number;
    sparsity?: number;
    format?: string;
    name?: string;
    memory_mb?: number;
    percentiles?: MatStatistics['percentiles'];
    nan_count?: number;
    inf_count?: number;
    [key: string]: unknown;
}

export interface MatStatistics {
    min?: number | null;
    max?: number | null;
    mean?: number | null;
    std?: number | null;
    note?: string;
    error?: string;
    percentiles?: {
        p5?: number | null;
        p25?: number | null;
        p50?: number | null;
        p75?: number | null;
        p95?: number | null;
    } | null;
    nan_count?: number | null;
    inf_count?: number | null;
    sparsity?: number | null;
    memory_mb?: number | null;
}

export interface MatFileData {
    [key: string]: MatVariable;
}

export interface ParserResult {
    success: boolean;
    data?: MatFileData;
    error?: string;
    version?: string;
    file_path?: string;
    fingerprint?: string;
    metadata?: Record<string, MatVariable>;
}

export interface SliceResult {
    success: boolean;
    data?: {
        _type: string;
        shape: number[];
        dtype: string;
        axis: number;
        index: number;
        encoded_data: string;
        encoding?: string;
        complex?: boolean;
        stride?: number;
        axes?: number[];
        indices?: number[];
        region?: number[];
        statistics: MatStatistics;
    };
    error?: string;
    variable_name?: string;
}
export type MatEdit =
    | { op: 'rename'; oldName: string; newName: string }
    | { op: 'delete'; name: string }
    | { op: 'add'; name: string; value: unknown };

export interface PlaneOptions {
    axes?: number[];
    indices?: number[];
    transform?: 'none' | 'fft' | 'ifft';
    region?: number[];
    stride?: number;
    precision?: 'native' | 'float32';
}

export interface ViewState extends PlaneOptions {
    variableName: string;
    mode?: 'magnitude' | 'phase' | 'real' | 'imag';
    window?: number[];
    logMode?: boolean;
    colormap?: string;
}

export interface DocumentContext {
    revision: number;
    dirty: boolean;
    fingerprint: string;
    view?: ViewState;
}

export interface SaveRequest {
    source_path: string;
    fingerprint: string;
    dest_fingerprint: string | null;
    edits: MatEdit[];
}
export interface WriteResult {
    success: boolean;
    error?: string;
    code?: string;
    fingerprint?: string;
    variable_count?: number;
    [key: string]: unknown;
}
