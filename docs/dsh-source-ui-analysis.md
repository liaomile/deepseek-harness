# DSH 源码界面分析与改版设计说明

> 依据：liaomile/deepseek-harness 源码只读分析（apps/web + packages/client）。
> 结论先行：DSH 界面本身已经是成熟的三栏插件化架构，之前的设计稿是凭空画的，
> 所以不对。正确做法是**以源码界面为基线，只改交互与适配层**，不重画。

## 一、真实布局分区（ui-layout / AppFrame）

三栏栅格壳，注册进 built-in `root` slot，web shell 只渲染 root：

| 区域 | slot | 几何规则（columns.ts 实测） |
|---|---|---|
| 左侧栏 sidebar | `sidebar` | 默认 280px，拖拽范围 264–420px；折叠为 56px 图标轨道；视口 <1024px 自动折叠，<768px 变抽屉覆盖 |
| 中间 center | `main` | 最小宽度 400px 受保护；显示 Conversation 或全局面板（二选一，activePanelId 切换） |
| 右侧栏 rightbar | `rightbar` | 是一条"轨道"不是盒子：面板锚定右边缘，默认占帧宽 45%，最小 300px，最大 70%；空间不足时先收缩、再失去轨道悬浮于中间之上；支持 fullscreen 形态 |
| 底部/浮层/前导 | `shell.bottom` / `shell.overlay` / `shell.leading` | 状态条、浮层、标题栏前导控件 |

拖拽手柄：pointer capture + rAF 节流，左右栏均可拖宽。列宽求解顺序：
右栏先让步，中间 400px 底线最后才破。每个栏位 occupant 自己绑定 Session
并上报所需几何（shown/track/fullscreen 经 ctx.layout）。

## 二、各模块职责

- **web（AppWebEntry）**：启动装配——boot/boot-client/mount，插件清单加载、
  注入、loader 状态页、窗口拖拽区。界面不是单体应用，是插件拼装。
- **ui-layout**：三栏壳、列宽求解、拖拽、主题呈现、文档标题。
- **ui-sidebar**：左侧栏外壳——品牌行、New Session、折叠控件、滚动席位、
  底部固定 Settings 席位。功能插件往席位里填（workspace 填
  `sidebar.workspaces`，settings 填 `sidebar.settings`）。
- **ui-workspace**：Workspace 浏览器与选择器——分组/扁平会话行（即历史记录）、
  管理操作、目录选择。**历史记录在这里，不在 sidebar 本体。**
- **ui-session**：Session Controller 列表与逐会话上下文的 React/Slot 适配器。
- **ui-conversation**：target-neutral 对话装配——事件/视图注册表、逐会话
  binding、输入状态、composer 席位（含临时 takeover，如审批/提问接管输入框）。
- **ui-chat**：对话渲染 target——transcript、历史图片、滚动恢复、轮次过程
  折叠、工作步骤展示模式（思考预览/过程显隐）、token 用量、轮次页脚。
- **ui-tool**：工具调用展示——完整调用树（root + 嵌套子调用），按工具名
  keyed slot 分发原子卡片，无注册工具用通用卡片；失败/中断有明确状态表达。
- **ui-sidebar-right**：右侧停靠面——每会话一个、两种呈现形态、导航控制器
  `ctx.sidebarRight`、tab 类型注册表 `ctx.sidebarRightTabs`、Tab 域
  （tab 如何被导航到、能活多久）。具体 tab 由插件注册：files（文件树）、
  terminal、browser、documentpreview、plan 审阅等。
- **ui-plan**：plan 模式徽章（composer 内）；提交的计划自动在右侧栏打开审阅，
  批准/拒绝后仍可从产物卡片重开，刷新后从会话历史恢复。
- **ui-jobs**：会话头部后台任务列表——运行数指示、可展开流式输出面板
  （收起即停流）、进行中/已结束分组。
- **ui-primitives**：共享原子组件——Button、DiffBlock、CodeCard、终端/读取/
  差异/搜索/网页输出卡片、Markdown+数学公式渲染、ConnectionIndicator。
- **ui-theme**：设计令牌与样式——base/design-platform/onboarding/shiki 等，
  品牌字体 Montserrat（woff2 内置），正文字体系统栈。

## 三、现有交互（源码已实现，不是设想）

1. **折叠**：左栏折叠为 56px 图标轨道（不是完全消失）；<1024px 自动折叠、
   手动展开覆盖；<768px 抽屉。右栏无轨道时悬浮，fullscreen 时隐藏拖拽柄。
2. **右栏**：tab 化停靠面，每会话独立；plan 提交自动打开、产物卡片重开聚焦
   已有 tab；文件树/终端/浏览器/文档预览都是注册 tab。
3. **思考/过程**：轮次过程折叠（turn process folding）；工作步骤展示模式控制
   思考预览与过程显隐，完全展开模式保持已完成轮次过程行可见。
4. **工具卡**：调用树嵌套展示；折叠行显示关键信息（如 web_fetch 的 URL
   可点）；失败命令有退出码胶囊；运行中/成功/后台不加噪音标记。
5. **输入**：composer 席位化——plan 徽章、权限预设、模型选择、命令菜单
   （`+` 菜单 / `/plan`）都占席位；审批/提问可临时 takeover 输入框。
6. **状态**：jobs 头部指示、ConnectionIndicator、token 用量、轮次页脚。

## 四、主题色与字体

- 字体：正文系统栈（-apple-system / Segoe UI / PingFang SC…），品牌字
  Montserrat；内容字号 14px/24px 行高，标题 21/19/18px 阶梯，字号可调
  （--dsh-content-font-delta）。
- 色彩：设计令牌体系（--dsw-*），品牌蓝系（#3964fe / #2a2fb6 一带）+
  功能色板（橙/粉/紫/青/绿用于状态与图表）；有 onboarding 独立样式、
  shiki 代码高亮主题、渐变文字等。整体是冷色科技风，不是暖米色。

## 五、保留什么、改什么

### 保留（源码已成熟，动了是倒退）
- 三栏壳与列宽求解、56px 轨道折叠、右栏轨道/悬浮/全屏三形态
- slot 插件体系：sidebar 席位、rightbar tab 注册表、tool keyed slot、composer 席位
- 轮次过程折叠、工具调用树、plan 右栏审阅、jobs 头部指示
- 设计令牌与字体体系

### 按 Claude 主流交互改（只改体验层，不动架构）
1. **思考折叠默认态**：进行中展开、完成自动收成一行摘要（源码已有过程折叠，
   需确认默认策略与 Claude 一致：完成即收）。
2. **右栏触发时机**：产物（diff/plan/文件）出现时自动打开对应 tab 并聚焦，
   无产物时不占轨道——源码 plan 已如此，推广到 diff/文件变更。
3. **消息操作**：hover 显示复制/重试/分支（fork 已有继承历史支持），常显
   操作收敛。
4. **流式与停止**：生成中停止按钮常驻 composer，停止后保留已生成内容。
5. **空状态**：新会话居中问候 + 常用任务入口（源码有 onboarding 样式可复用），
   不用另画一套。
6. **颜色**：KAE 已确认暖白+陶土橙方向——通过改设计令牌（--dsw-*）实现，
   不改组件结构；品牌蓝降为功能色。科技感靠等宽数据、状态灯、轨道图标，
   不靠换布局。

## 六、适配 VS Code 扩展 Webview

核心判断：**整个 DSH 界面进一个 Webview，不要拆成多个 VS Code 视图。**
理由：三栏壳、slot 体系、右栏 tab 域都是自洽的，拆开等于重写布局层，
且 VS Code 侧边栏宽度/折叠语义与 DSH 轨道折叠冲突。

- **宿主形态**：扩展提供一个 WebviewPanel（编辑器区标签页）承载完整 DSH
  界面；活动栏图标 + 命令负责打开/聚焦；状态栏项显示引擎状态灯。
- **引擎**：desktop-host 作为扩展托管子进程，Webview 经扩展宿主中转与引擎
  通信（postMessage ↔ 本地接口），引擎挂了自动重启并在界面内明确报错。
- **与 VS Code 原生能力打通**（这是扩展形态的增益，源码已有对应点）：
  - ui-tool 的"打开文件"回调 → VS Code 打开编辑器并定位行
  - DiffBlock / 右栏 diff tab → 可选跳 VS Code 原生 diff 编辑器
  - ui-sidebar-files 文件树 → 与工作区文件同步，点选在编辑器打开
  - ui-workspace 目录选择 → 用 VS Code 工作区文件夹，免二次选择
  - 主题：设计令牌映射 VS Code 主题变量，跟随用户深/浅色
- **历史记录**：ui-workspace 会话行原样保留；数据存用户目录、按项目 ID
  绑定（修掉路径字符串绑定导致的"历史看不见"）。
- **账号/onboarding**：本地模式跳过云账号校验直接进主界面（修掉 face 卡
  onboarding）；云功能恢复后再作为可选登录。
- **打包**：.vsix 分发，成熟后上插件市场；引擎与界面随扩展一并打包。

## 七、落地顺序

1. 最小版：扩展壳 + Webview 承载现有界面 + 引擎子进程，能装、能开、
   能对话、历史可见（先修 onboarding 卡死与历史绑定两个现行故障）。
2. 令牌换色（暖白+陶土橙）+ 上述 Claude 式交互默认策略。
3. VS Code 原生打通：打开文件、原生 diff、工作区同步、主题跟随。
4. 沙箱执行 + 先测后合完整链路，.vsix 发布。
