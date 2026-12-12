import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { EngineManager } from './engine';
import {
  HostMessage,
  ThemeKindName,
  WebviewMessage,
  WorkspaceInfo,
} from './messages';

/**
 * DSH 主面板：整个 DSH 界面进一个 WebviewPanel（编辑器区标签页）。
 *
 * - 配了 dsh.webDistPath 且产物存在 -> 承载真实 DSH web 界面，
 *   注入 streamBaseUrl 与宿主桥（window.__DSH_VSCODE__）。
 * - 没配/不存在 -> 占位页：显示引擎状态、工作区、主题，
 *   并明确提示下一步配置什么（不装死）。
 *
 * 原生打通：openFile / openDiff / 工作区同步 / 主题跟随，见 messages.ts。
 */
export class DshPanel {
  static readonly viewType = 'dsh.panel';
  private static current: DshPanel | undefined;

  private readonly disposables: vscode.Disposable[] = [];
  private webDistLoaded = false;

  static createOrShow(
    extensionUri: vscode.Uri,
    engine: EngineManager,
    log: vscode.OutputChannel,
  ): DshPanel {
    const column = vscode.window.activeTextEditor?.viewColumn ?? vscode.ViewColumn.One;
    if (DshPanel.current) {
      DshPanel.current.panel.reveal(column);
      return DshPanel.current;
    }
    const panel = vscode.window.createWebviewPanel(
      DshPanel.viewType,
      'Nova DSH',
      column,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: DshPanel.resourceRoots(extensionUri),
      },
    );
    DshPanel.current = new DshPanel(panel, extensionUri, engine, log);
    return DshPanel.current;
  }

  private static webDistPath(): string {
    return vscode.workspace
      .getConfiguration('dsh')
      .get<string>('webDistPath', '')
      .trim();
  }

  private static resourceRoots(extensionUri: vscode.Uri): vscode.Uri[] {
    const roots = [vscode.Uri.joinPath(extensionUri, 'media')];
    const dist = DshPanel.webDistPath();
    if (dist && fs.existsSync(dist)) {
      roots.push(vscode.Uri.file(dist));
    }
    return roots;
  }

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    private readonly extensionUri: vscode.Uri,
    private readonly engine: EngineManager,
    private readonly log: vscode.OutputChannel,
  ) {
    this.panel.iconPath = vscode.Uri.joinPath(extensionUri, 'media', 'icon.svg');
    this.render();

    this.panel.webview.onDidReceiveMessage(
      (msg: WebviewMessage) => void this.handleMessage(msg),
      null,
      this.disposables,
    );
    this.engine.onStatusChange(
      (engine) => this.post({ type: 'engineStatus', engine }),
      null,
      this.disposables,
    );
    vscode.workspace.onDidChangeWorkspaceFolders(
      () => this.post({ type: 'workspaceChanged', workspace: this.workspaceInfo() }),
      null,
      this.disposables,
    );
    vscode.window.onDidChangeActiveColorTheme(
      () => this.post({ type: 'themeChanged', theme: this.themeName() }),
      null,
      this.disposables,
    );
    // 配置变化（引擎路径/webDist/本地模式）后重渲染并重启引擎。
    vscode.workspace.onDidChangeConfiguration(
      (e) => {
        if (e.affectsConfiguration('dsh.webDistPath')) {
          this.panel.webview.options = {
            enableScripts: true,
            localResourceRoots: DshPanel.resourceRoots(this.extensionUri),
          };
          this.render();
        }
        if (
          e.affectsConfiguration('dsh.engineCommand') ||
          e.affectsConfiguration('dsh.enginePort') ||
          e.affectsConfiguration('dsh.localMode')
        ) {
          void this.engine.restart();
        }
      },
      null,
      this.disposables,
    );

    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
  }

  private post(msg: HostMessage): void {
    void this.panel.webview.postMessage(msg);
  }

  private workspaceInfo(): WorkspaceInfo {
    return {
      folders: (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath),
      name: vscode.workspace.name,
    };
  }

  private themeName(): ThemeKindName {
    switch (vscode.window.activeColorTheme.kind) {
      case vscode.ColorThemeKind.Light:
        return 'light';
      case vscode.ColorThemeKind.HighContrast:
        return 'highContrast';
      case vscode.ColorThemeKind.HighContrastLight:
        return 'highContrastLight';
      default:
        return 'dark';
    }
  }

  private async handleMessage(msg: WebviewMessage): Promise<void> {
    switch (msg.type) {
      case 'ready':
        this.post({
          type: 'init',
          engine: this.engine.currentStatus,
          workspace: this.workspaceInfo(),
          theme: this.themeName(),
          webDistLoaded: this.webDistLoaded,
        });
        break;
      case 'openFile': {
        const uri = vscode.Uri.file(msg.path);
        const doc = await vscode.workspace.openTextDocument(uri);
        const editor = await vscode.window.showTextDocument(doc, {
          preview: false,
        });
        if (msg.line !== undefined) {
          const pos = new vscode.Position(
            Math.max(0, msg.line - 1),
            Math.max(0, (msg.column ?? 1) - 1),
          );
          editor.selection = new vscode.Selection(pos, pos);
          editor.revealRange(
            new vscode.Range(pos, pos),
            vscode.TextEditorRevealType.InCenter,
          );
        }
        break;
      }
      case 'openDiff': {
        const title =
          msg.title ??
          `${path.basename(msg.leftPath)} ↔ ${path.basename(msg.rightPath)}`;
        await vscode.commands.executeCommand(
          'vscode.diff',
          vscode.Uri.file(msg.leftPath),
          vscode.Uri.file(msg.rightPath),
          title,
        );
        break;
      }
      case 'restartEngine':
        await this.engine.restart();
        break;
      case 'configureEngine':
        await vscode.commands.executeCommand('dsh.configureEngine');
        break;
      case 'getWorkspace':
        this.post({ type: 'workspaceChanged', workspace: this.workspaceInfo() });
        break;
    }
  }

  private render(): void {
    const dist = DshPanel.webDistPath();
    const indexHtml = dist ? path.join(dist, 'index.html') : '';
    if (dist && fs.existsSync(indexHtml)) {
      this.webDistLoaded = true;
      this.panel.webview.html = this.webDistHtml(dist, indexHtml);
      this.log.appendLine(`[panel] 已加载 DSH web 构建产物: ${dist}`);
    } else {
      this.webDistLoaded = false;
      this.panel.webview.html = this.placeholderHtml(
        dist
          ? `配置的 dsh.webDistPath 不存在或缺 index.html：${dist}`
          : undefined,
      );
      this.log.appendLine('[panel] 未配置 webDist，显示占位页。');
    }
  }

  /**
   * 承载真实 DSH web 构建产物。
   * 注入点（与 apps/web/src/main.ts 的 desktop boot 约定对齐）：
   * - window.__DSH_TRANSPORT__ = { ownsHost: true, streamBaseUrl }
   * - window.__DSH_VSCODE__ = { postMessage } 宿主桥（openFile/openDiff 等）
   * 资源路径经 asWebviewUri 改写；CSP 只放行 webview 自身与引擎本地端口。
   */
  private webDistHtml(dist: string, indexHtml: string): string {
    const webview = this.panel.webview;
    const baseUri = webview.asWebviewUri(vscode.Uri.file(dist + path.sep));
    const nonce = getNonce();
    const streamBaseUrl = this.engine.streamBaseUrl();
    let html = fs.readFileSync(indexHtml, 'utf8');

    // 相对资源路径改写到 webview 资源域（绝对 http(s) 与 data: 不动）。
    html = html.replace(
      /(src|href)="(?!https?:|data:|#)([^"]+)"/g,
      (_m, attr: string, rel: string) =>
        `${attr}="${baseUri.toString()}${rel.replace(/^\.?\//, '')}"`,
    );

    const bridge = `
<script nonce="${nonce}">
  window.__DSH_TRANSPORT__ = { ownsHost: true, streamBaseUrl: ${JSON.stringify(streamBaseUrl)} };
  (function () {
    const vscodeApi = acquireVsCodeApi();
    window.__DSH_VSCODE__ = {
      postMessage: (msg) => vscodeApi.postMessage(msg),
      openFile: (path, line, column) => vscodeApi.postMessage({ type: 'openFile', path, line, column }),
      openDiff: (leftPath, rightPath, title) => vscodeApi.postMessage({ type: 'openDiff', leftPath, rightPath, title }),
      restartEngine: () => vscodeApi.postMessage({ type: 'restartEngine' }),
    };
    window.addEventListener('message', (e) => {
      window.__DSH_HOST_MESSAGE__ = e.data;
      window.dispatchEvent(new CustomEvent('dsh-host-message', { detail: e.data }));
    });
    vscodeApi.postMessage({ type: 'ready' });
  })();
</script>`;

    const csp = [
      `default-src 'none'`,
      `img-src ${webview.cspSource} https: data:`,
      `font-src ${webview.cspSource} data:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}' ${webview.cspSource}`,
      // 引擎本地服务：stream / API / WebSocket。
      `connect-src ${streamBaseUrl} ws://127.0.0.1:* http://127.0.0.1:*`,
      `worker-src ${webview.cspSource} blob:`,
    ].join('; ');

    html = html.replace(
      /<head([^>]*)>/i,
      `<head$1>\n<meta http-equiv="Content-Security-Policy" content="${csp}">\n${bridge}`,
    );
    return html;
  }

  /** 占位页：状态可见、报错明确、给出下一步。暖白+陶土橙令牌方向。 */
  private placeholderHtml(distError?: string): string {
    const webview = this.panel.webview;
    const nonce = getNonce();
    const csp = [
      `default-src 'none'`,
      `style-src 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
      `img-src ${webview.cspSource} data:`,
    ].join('; ');
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Nova DSH</title>
<style>
  :root {
    --bg: var(--vscode-editor-background, #faf7f2);
    --fg: var(--vscode-editor-foreground, #2b2118);
    --muted: var(--vscode-descriptionForeground, #8a7a6a);
    --accent: #c96f4a;
    --card: var(--vscode-editorWidget-background, #ffffff);
    --border: var(--vscode-editorWidget-border, #e8ddd2);
    --ok: #3fb950; --warn: #d29922; --err: #f85149;
  }
  body { margin: 0; padding: 40px; background: var(--bg); color: var(--fg);
         font-family: -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
  h1 { font-size: 28px; margin: 0 0 8px; }
  h1 span { color: var(--accent); }
  .sub { color: var(--muted); margin-bottom: 28px; line-height: 1.6; }
  .card { background: var(--card); border: 1px solid var(--border);
          border-radius: 14px; padding: 20px 24px; margin-bottom: 16px; max-width: 720px; }
  .row { display: flex; align-items: center; gap: 10px; padding: 6px 0; font-size: 15px; }
  .dot { width: 11px; height: 11px; border-radius: 50%; background: var(--muted); flex: none; }
  .dot.running { background: var(--ok); box-shadow: 0 0 8px var(--ok); }
  .dot.starting { background: var(--warn); box-shadow: 0 0 8px var(--warn); }
  .dot.error { background: var(--err); box-shadow: 0 0 8px var(--err); }
  .err { color: var(--err); line-height: 1.6; }
  .mono { font-family: ui-monospace, Consolas, monospace; font-size: 13px; color: var(--muted);
          word-break: break-all; }
  button { background: var(--accent); color: #fff; border: 0; border-radius: 10px;
           padding: 10px 20px; font-size: 15px; cursor: pointer; margin-right: 10px; }
  button.ghost { background: transparent; color: var(--accent);
                 border: 1px solid var(--accent); }
  ol { line-height: 1.9; margin: 8px 0 0; padding-left: 22px; }
  code { font-family: ui-monospace, Consolas, monospace; background: var(--bg);
         padding: 1px 6px; border-radius: 6px; font-size: 13px; }
</style>
</head>
<body>
  <h1>Nova <span>DSH</span></h1>
  <div class="sub">扩展骨架已就绪，正在等待接入真实 DSH 界面与引擎。<br>
  状态如实显示在下面——起不来会明确报错，不装死。</div>

  <div class="card">
    <div class="row"><div class="dot" id="dot"></div><b id="state">引擎状态加载中…</b>
      <span class="mono" id="mode"></span></div>
    <div class="row mono" id="stream"></div>
    <div class="row err" id="error"></div>
    <div class="row" style="margin-top:10px">
      <button id="restart">重启引擎</button>
      <button class="ghost" id="configure">配置引擎路径</button>
    </div>
  </div>

  <div class="card">
    <div class="row"><b>工作区</b><span class="mono" id="workspace">—</span></div>
    <div class="row"><b>主题</b><span class="mono" id="theme">—</span></div>
    ${distError ? `<div class="row err">${escapeHtml(distError)}</div>` : ''}
  </div>

  <div class="card">
    <b>接入真实 DSH 界面（下一步）</b>
    <ol>
      <li>构建 DSH web：<code>apps/web</code> 产出 dist（含 index.html）</li>
      <li>设置 <code>dsh.webDistPath</code> 指向该 dist 目录</li>
      <li>设置 <code>dsh.engineCommand</code> 指向 desktop-host 可执行文件</li>
      <li>重新打开面板——完整三栏界面将直接承载进来</li>
    </ol>
  </div>

<script nonce="${nonce}">
  const vscodeApi = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const stateText = { stopped: '引擎已停止', starting: '引擎启动中…',
                      running: '引擎运行中', error: '引擎出错' };
  function renderEngine(e) {
    $('dot').className = 'dot ' + e.state;
    $('state').textContent = stateText[e.state] || e.state;
    $('mode').textContent = e.localMode ? '本地模式' : '云端模式';
    $('stream').textContent = e.streamBaseUrl ? 'streamBaseUrl: ' + e.streamBaseUrl : '';
    $('error').textContent = e.error || '';
  }
  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (m.type === 'init' || m.type === 'engineStatus') renderEngine(m.engine);
    if (m.type === 'init' || m.type === 'workspaceChanged') {
      const w = m.workspace;
      $('workspace').textContent = w.folders.length ? w.folders.join('  ·  ') : '（未打开文件夹）';
    }
    if (m.type === 'init' || m.type === 'themeChanged') $('theme').textContent = m.theme;
  });
  $('restart').addEventListener('click', () => vscodeApi.postMessage({ type: 'restartEngine' }));
  $('configure').addEventListener('click', () => vscodeApi.postMessage({ type: 'configureEngine' }));
  vscodeApi.postMessage({ type: 'ready' });
</script>
</body>
</html>`;
  }

  private dispose(): void {
    DshPanel.current = undefined;
    this.panel.dispose();
    while (this.disposables.length) {
      this.disposables.pop()?.dispose();
    }
  }
}

function getNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let text = '';
  for (let i = 0; i < 32; i++) {
    text += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return text;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
