# Nova DSH — VS Code 扩展（骨架）

整个 DSH（DeepSeek Harness）界面搬进原生 VS Code 的扩展形态。
依据：`../docs/dsh-source-ui-analysis.md` 第六节——**整个界面进一个
WebviewPanel，不拆多个 VS Code 视图**；扩展只做入口、引擎托管、状态栏灯，
并打通 VS Code 原生能力（打开文件 / 原生 diff / 工作区 / 主题跟随）。

当前是**最小版骨架**：能装、能开、状态如实显示；真实 DSH 界面与引擎
通过配置接入（见下），未接入时显示占位页并明确提示，不装死。

## 结构

```
extension/
├── package.json          # 活动栏容器、命令、配置、activationEvents
├── tsconfig.json
├── .vscodeignore
├── media/icon.svg        # 活动栏/面板图标
└── src/
    ├── extension.ts      # 入口：命令、状态栏灯、活动栏启动器
    ├── panel.ts          # 单 WebviewPanel：占位页 / 承载 web 构建产物 + CSP + 宿主桥
    ├── engine.ts         # desktop-host 子进程托管：启动/健康检查/自动重启/报错
    └── messages.ts       # Webview <-> 宿主消息协议
```

## 功能

- **命令**：`DSH: 打开面板`（Ctrl+Shift+D）、`DSH: 重启引擎`、
  `DSH: 查看引擎日志`、`DSH: 配置引擎路径`
- **状态栏灯**：运行中 / 启动中 / 已停止 / 出错 + 本地模式标记，点击打开面板
- **引擎托管**：启动 → 健康检查（`GET /health`）→ 挂了自动重启
  （退避 1/2/4/8/16s，上限 5 次）；找不到引擎明确报错并给配置入口
- **本地模式**（默认开）：给引擎传 `DSH_LOCAL_MODE=1` / `NOVA_DEV_TRUST=1`，
  跳过云账号校验直接进主界面（修 face 卡 onboarding）
- **原生打通**（Webview 消息）：`openFile`（定位行）、`openDiff`
  （VS Code 原生 diff 编辑器）、工作区路径同步、主题跟随推送
- **界面承载**：配好 `dsh.webDistPath` 后，Webview 直接加载 DSH web
  构建产物，注入 `window.__DSH_TRANSPORT__ = { ownsHost, streamBaseUrl }`
  与 `window.__DSH_VSCODE__` 宿主桥，CSP 只放行 webview 资源与引擎本地端口

## 配置

| 配置 | 说明 |
|---|---|
| `dsh.engineCommand` | desktop-host 可执行文件路径（留空依次找 `DSH_ENGINE_PATH`、扩展 `engine/` 目录） |
| `dsh.engineArgs` | 引擎启动参数 |
| `dsh.enginePort` | 引擎本地端口（默认 57323），健康检查与 streamBaseUrl 基于此 |
| `dsh.engineHealthPath` | 健康检查路径（默认 `/health`） |
| `dsh.webDistPath` | DSH web 构建产物目录（apps/web 的 dist，含 index.html） |
| `dsh.localMode` | 本地模式（默认开） |
| `dsh.autoRestartEngine` | 引擎自动重启（默认开） |
| `dsh.openPanelOnStartup` | 启动自动打开面板（默认关） |

## 开发 / 打包

```bash
npm install
npm run compile        # tsc -> out/
# F5 在 Extension Development Host 里调试
npm run package        # vsce package -> .vsix（需 @vscode/vsce）
```

## 接真实 DSH 还需要什么（下一步）

1. **web 构建产物**：构建 `apps/web` 得到 dist，确认产物是相对路径资源、
   入口读 `window.__DSH_TRANSPORT__.streamBaseUrl` 连引擎；
   若产物用了绝对路径或 service worker，需在构建配置里适配 webview 资源域。
2. **引擎可执行文件**：desktop-host 打包成单文件可执行（或 Node 入口+
   运行时），约定：读 `DSH_ENGINE_PORT` 监听、`GET /health` 返回 2xx、
   读 `DSH_LOCAL_MODE` 跳过云校验；放进扩展 `engine/` 目录随 .vsix 分发。
3. **宿主桥对接**：DSH 界面侧把"打开文件/diff"回调接到
   `window.__DSH_VSCODE__.openFile/openDiff`，工作区与主题监听
   `dsh-host-message` 事件（init / engineStatus / workspaceChanged / themeChanged）。
4. **历史绑定修复**：会话数据按项目 ID 绑定（ui-workspace 侧），
   不再按路径字符串过滤。
5. **令牌换色**：暖白+陶土橙通过改 `--dsw-*` 设计令牌实现，不动组件。
