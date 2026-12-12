import * as vscode from 'vscode';
import { EngineManager } from './engine';
import { DshPanel } from './panel';
import { EngineStatus } from './messages';

/**
 * Nova DSH 扩展入口。
 *
 * 形态（docs/dsh-source-ui-analysis.md 第六节）：
 * - 活动栏图标 + 命令打开/聚焦编辑器区 WebviewPanel，整个 DSH 界面进一个面板；
 * - 活动栏侧边栏只放启动器（viewsWelcome），不拆 DSH 视图；
 * - 引擎 desktop-host 由扩展托管子进程，状态栏灯显示运行状态；
 * - 本地模式默认开：跳过云账号校验直接进主界面。
 */
export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel('DSH Engine');
  const engine = new EngineManager(context.extensionUri, log);
  context.subscriptions.push(log, engine);

  // 状态栏灯：运行中/启动中/已停止/出错 + 本地模式，点击打开面板。
  const statusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    100,
  );
  statusBar.command = 'dsh.open';
  context.subscriptions.push(statusBar);
  const renderStatusBar = (s: EngineStatus): void => {
    const icon =
      s.state === 'running'
        ? '$(circle-filled)'
        : s.state === 'starting'
          ? '$(sync~spin)'
          : s.state === 'error'
            ? '$(error)'
            : '$(circle-outline)';
    const label =
      s.state === 'running'
        ? 'DSH 运行中'
        : s.state === 'starting'
          ? 'DSH 启动中'
          : s.state === 'error'
            ? 'DSH 引擎出错'
            : 'DSH 已停止';
    statusBar.text = `${icon} ${label}${s.localMode ? ' · 本地' : ''}`;
    statusBar.tooltip =
      (s.error ? `${s.error}\n` : '') +
      (s.streamBaseUrl ? `${s.streamBaseUrl}\n` : '') +
      '点击打开 DSH 面板';
    statusBar.backgroundColor =
      s.state === 'error'
        ? new vscode.ThemeColor('statusBarItem.errorBackground')
        : undefined;
    statusBar.show();
  };
  renderStatusBar(engine.currentStatus);
  context.subscriptions.push(engine.onStatusChange(renderStatusBar));

  context.subscriptions.push(
    vscode.commands.registerCommand('dsh.open', () => {
      DshPanel.createOrShow(context.extensionUri, engine, log);
      // 打开面板时确保引擎在拉起（已运行则无操作）。
      void engine.start();
    }),
    vscode.commands.registerCommand('dsh.restartEngine', async () => {
      const s = await engine.restart();
      if (s.state === 'error' && s.error) {
        void vscode.window.showErrorMessage(`DSH 引擎：${s.error}`);
      }
    }),
    vscode.commands.registerCommand('dsh.showEngineLog', () => log.show()),
    vscode.commands.registerCommand('dsh.configureEngine', async () => {
      const picked = await vscode.window.showOpenDialog({
        canSelectFiles: true,
        canSelectFolders: false,
        canSelectMany: false,
        openLabel: '选择 DSH 引擎（desktop-host）',
      });
      if (picked?.[0]) {
        await vscode.workspace
          .getConfiguration('dsh')
          .update('engineCommand', picked[0].fsPath, vscode.ConfigurationTarget.Global);
        void vscode.window.showInformationMessage(
          `DSH 引擎路径已设置：${picked[0].fsPath}，正在重启引擎…`,
        );
        await engine.restart();
      }
    }),
  );

  // 活动栏启动器视图：空树 + viewsWelcome 按钮（见 package.json）。
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('dsh.launcher', {
      getTreeItem: (item: vscode.TreeItem) => item,
      getChildren: () => [],
    }),
  );

  // 启动即拉引擎（状态栏灯第一时间真实），面板按配置决定是否自动打开。
  void engine.start();
  if (
    vscode.workspace
      .getConfiguration('dsh')
      .get<boolean>('openPanelOnStartup', false)
  ) {
    DshPanel.createOrShow(context.extensionUri, engine, log);
  }
}

export function deactivate(): void {
  // EngineManager 已注册进 context.subscriptions，dispose 时停引擎。
}
