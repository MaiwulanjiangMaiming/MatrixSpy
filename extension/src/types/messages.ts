import type { MatStatistics, ParserResult, PlaneOptions, SliceResult, ViewState } from './index';

interface SliceQuery extends PlaneOptions {
    variableName: string;
    axis: number;
    index: number;
    revision: number;
    requestId: number;
}

export type WebviewToExtension =
    | { command: 'ready' }
    | { command: 'loadStats'; variableName: string; revision: number; requestId: number }
    | ({ command: 'loadSlice' } & SliceQuery)
    | {
          command: 'variableSelected';
          variableName: string;
          view?: ViewState;
          revision?: number;
          varInfo: { shape?: number[]; dtype?: string; memory_mb?: number } | null;
      }
    | { command: 'openExternal'; url: string }
    | { command: 'exportData'; view?: ViewState; revision?: number };

export type ExtensionToWebview =
    | {
          command: 'statsLoaded';
          variableName: string;
          revision: number;
          requestId: number;
          statistics?: MatStatistics;
          success: boolean;
          error?: string;
      }
    | { command: 'fileLoaded'; revision: number; data: ParserResult; customColormaps: Record<string, number[][]> }
    | ({
          command: 'sliceLoaded';
          success: boolean;
          data?: SliceResult['data'] | null;
          error?: string | null;
      } & SliceQuery)
    | { command: 'showVariable'; variableName: string }
    | { command: 'error'; error: string; retryable?: boolean }
    | { command: 'loadingStart'; message: string }
    | { command: 'loadingProgress'; progress: number; stage: string };
