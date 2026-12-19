# nova CLI（骨架）

Agent + CLI 生态的入口。设计见 `../docs/agent-cli-ecosystem-design.md`。

## 命令

```bash
nova                      # 交互式对话（占位）
nova run "<任务>"          # 一次性执行任务（占位）
nova serve [--port N]     # 本地服务，GET /health 返回 {"status":"ok"}
nova skill list           # 列出已安装技能（读 ~/.nova/skills.json，可用 NOVA_SKILLS_MANIFEST 覆盖路径）
nova skill install <name> # 安装技能（占位，待技能市场）
nova --help / --version
```

## 开发

```bash
npm install   # 仅 devDependencies（typescript / @types/node）
npm run check # TypeScript strict 自检
npm run build # 输出 dist/cli.js
node dist/cli.js --help
```

无运行时依赖，只用 Node 内置模块（Node >= 18）。
下一步：`serve` / `run` 接真实 DSH 引擎服务。
