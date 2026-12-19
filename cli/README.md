# nova CLI

Agent + CLI 生态的入口。设计见 `../docs/agent-cli-ecosystem-design.md`。

引擎为真实 DSH（官方 `@deepseek-ai/dsh` CLI），nova 只做适配层，不改 DSH 业务代码。

## 命令

```bash
nova                      # 启动 DSH 界面服务（同 serve）
nova serve [--port N]     # 委托 dsh web，托管真实 DSH 界面（默认端口 18789）
nova run "<任务>"          # 委托 dsh headless，一次性执行并打印答案
nova skill list           # 列出已安装技能（读 ~/.nova/skills.json，可用 NOVA_SKILLS_MANIFEST 覆盖）
nova skill install <name> # 安装技能（占位，待技能市场）
nova --help / --version
```

## 引擎安装与解析

dsh 二进制解析顺序：`$NOVA_DSH_BIN` → `~/.nova/engine/node_modules/.bin/dsh`
→ 仓库旁 `.dsh-engine/` → PATH 上的 `dsh`。找不到时明确报错。

```bash
mkdir -p ~/.nova/engine && cd ~/.nova/engine
npm init -y && npm install @deepseek-ai/dsh
```

模型凭据：`export DEEPSEEK_API_KEY=...`，或在 DSH 界面 Models 页填写。
无凭据时 `nova run` 会明确报 `MISSING_CREDENTIAL`，不装死。

## 验证记录（2026-12-19）

- 引擎 `@deepseek-ai/dsh@0.3.0-rc.4`（npm 发布包；源码仓库版本 0.2.2-rc.1，
  本地全量构建需 pnpm workspace + 大内存，未走源码构建路线）
- `nova serve --port 18791` → dsh web 启动，token 链接换 cookie 后
  `GET /` 返回 200、49543B、`<title>DeepSeek Harness</title>`（真实界面）
- `nova run` → 委托 headless，无 API key 时明确报 MISSING_CREDENTIAL
- 未验：浏览器内进主界面/历史可见/真实发送（需模型凭据 + 浏览器视觉确认）

## 开发

```bash
npm install   # 仅 devDependencies（typescript / @types/node）
npm run check # TypeScript strict 自检
npm run build # 输出 dist/cli.js
node dist/cli.js --help
```

无运行时依赖，只用 Node 内置模块（Node >= 18）。
