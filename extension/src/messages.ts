/**
 * Webview <-> 扩展宿主 消息协议。
 *
 * 整个 DSH 界面进一个 WebviewPanel（见 docs/dsh-source-ui-analysis.md 第六节），
 * 宿主只负责：打开/聚焦面板、引擎子进程托管、状态栏灯、原生能力打通。
 * 界面内部的三栏/slot/右栏 tab 全部由 DSH web 自己管理，不拆 VS Code 视图。
 */

export type EngineState = 'stopped' | 'starting' | 'running' | 'error';

export interface EngineStatus {
  state: EngineState;
  /** 本地模式（跳过云账号校验）。 */
  localMode: boolean;
  /** 引擎本地服务基地址，界面据此连 stream；引擎未就绪时为 undefined。 */
  streamBaseUrl?: string;
  /** 出错时的明确原因（不装死：找不到引擎、健康检查失败等都写这里）。 */
  error?: string;
  /** 自动重启已尝试次数。 */
  restartCount: number;
}

export interface WorkspaceInfo {
  /** VS Code 工作区文件夹绝对路径（ui-workspace 直接用，免二次选择）。 */
  folders: string[];
  /** 当前工作区名（无工作区时 undefined）。 */
  name?: string;
}

export type ThemeKindName = 'light' | 'dark' | 'highContrast' | 'highContrastLight';

/** 宿主 -> Webview */
export type HostMessage =
  | {
      type: 'init';
      engine: EngineStatus;
      workspace: WorkspaceInfo;
      theme: ThemeKindName;
      /** 是否已加载真实 DSH web 构建产物（false = 占位页）。 */
      webDistLoaded: boolean;
    }
  | { type: 'engineStatus'; engine: EngineStatus }
  | { type: 'workspaceChanged'; workspace: WorkspaceInfo }
  | { type: 'themeChanged'; theme: ThemeKindName };

/** Webview -> 宿主 */
export type WebviewMessage =
  /** 界面就绪，请求 init。 */
  | { type: 'ready' }
  /** ui-tool / 文件树点选：在 VS Code 编辑器打开文件并定位行。 */
  | { type: 'openFile'; path: string; line?: number; column?: number }
  /** DiffBlock / 右栏 diff：跳 VS Code 原生 diff 编辑器。 */
  | { type: 'openDiff'; leftPath: string; rightPath: string; title?: string }
  /** 界面内点"重启引擎"。 */
  | { type: 'restartEngine' }
  /** 界面内点"配置引擎路径"（找不到引擎时）。 */
  | { type: 'configureEngine' }
  /** 请求最新工作区信息。 */
  | { type: 'getWorkspace' };
