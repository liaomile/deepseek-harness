#!/usr/bin/env node
/**
 * nova — Agent + CLI 生态入口（骨架版）
 *
 * 命令面：
 *   nova                      交互式对话（占位，待接 DSH 引擎）
 *   nova run <task>           一次性执行任务（占位，待接 DSH 引擎）
 *   nova serve [--port N]     起本地 HTTP 服务，GET /health 返回 ok
 *   nova skill list           列出已安装技能（读技能清单文件）
 *   nova skill install <name> 安装技能（占位，待技能市场）
 *   nova --help / --version
 *
 * 只用 Node 内置模块，无运行时依赖。
 */
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const VERSION = "0.1.0";
const DEFAULT_PORT = 18789;

interface SkillEntry {
  name: string;
  version?: string;
  description?: string;
}

interface SkillManifest {
  skills: SkillEntry[];
}

function skillsManifestPath(): string {
  const fromEnv = process.env["NOVA_SKILLS_MANIFEST"];
  if (fromEnv !== undefined && fromEnv !== "") return fromEnv;
  return join(homedir(), ".nova", "skills.json");
}

function loadSkills(): SkillEntry[] {
  const path = skillsManifestPath();
  if (!existsSync(path)) return [];
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "skills" in parsed &&
      Array.isArray((parsed as SkillManifest).skills)
    ) {
      return (parsed as SkillManifest).skills.filter(
        (s): s is SkillEntry =>
          typeof s === "object" && s !== null && typeof s.name === "string",
      );
    }
    return [];
  } catch {
    console.error(`技能清单解析失败：${path}`);
    return [];
  }
}

function printHelp(): void {
  console.log(`nova ${VERSION} — DSH Agent CLI

用法：
  nova                      交互式对话
  nova run <task>           一次性执行任务
  nova serve [--port N]     起本地服务（默认端口 ${DEFAULT_PORT}，/health 探活）
  nova skill list           列出已安装技能
  nova skill install <name> 安装技能
  nova --help               显示帮助
  nova --version            显示版本`);
}

async function interactive(): Promise<void> {
  console.log(`nova ${VERSION}（交互模式占位：DSH 引擎尚未接入，输入 exit 退出）`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  rl.setPrompt("nova> ");
  rl.prompt();
  for await (const line of rl) {
    const text = line.trim();
    if (text === "exit" || text === "quit") break;
    if (text !== "") {
      console.log(`[占位] 已收到任务：「${text}」— 引擎接入后在此执行并流式返回。`);
    }
    rl.prompt();
  }
  rl.close();
}

function runTask(task: string): void {
  if (task === "") {
    console.error("用法：nova run <task>");
    process.exitCode = 2;
    return;
  }
  // 占位：真实实现将连接 DSH 引擎服务（nova serve）执行任务并流式输出。
  console.log(JSON.stringify({ status: "placeholder", task, engine: "not-connected" }));
}

function serve(port: number): void {
  const server = createServer((req, res) => {
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "ok", version: VERSION }));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  });
  server.on("error", (err: NodeJS.ErrnoException) => {
    console.error(`服务启动失败：${err.message}`);
    process.exitCode = 1;
  });
  server.listen(port, "127.0.0.1", () => {
    console.log(`nova serve 已启动：http://127.0.0.1:${port}（/health 探活，Ctrl+C 退出）`);
  });
}

function skillCommand(args: string[]): void {
  const sub = args[0];
  if (sub === "list") {
    const skills = loadSkills();
    if (skills.length === 0) {
      console.log(`暂无已安装技能（清单文件：${skillsManifestPath()}）`);
      return;
    }
    for (const s of skills) {
      const version = s.version !== undefined ? `@${s.version}` : "";
      const desc = s.description !== undefined ? ` — ${s.description}` : "";
      console.log(`${s.name}${version}${desc}`);
    }
    return;
  }
  if (sub === "install") {
    const name = args[1];
    if (name === undefined || name === "") {
      console.error("用法：nova skill install <name>");
      process.exitCode = 2;
      return;
    }
    // 占位：技能市场（第三步）上线后在此下载并写入清单。
    console.log(`[占位] 技能「${name}」安装通道待技能市场上线。`);
    return;
  }
  console.error("用法：nova skill <list|install>");
  process.exitCode = 2;
}

async function main(argv: string[]): Promise<void> {
  const cmd = argv[0];
  if (cmd === undefined) {
    await interactive();
    return;
  }
  switch (cmd) {
    case "--help":
    case "-h":
    case "help":
      printHelp();
      return;
    case "--version":
    case "-v":
    case "version":
      console.log(VERSION);
      return;
    case "run":
      runTask(argv.slice(1).join(" "));
      return;
    case "serve": {
      let port = DEFAULT_PORT;
      const portIdx = argv.indexOf("--port");
      if (portIdx !== -1) {
        const raw = argv[portIdx + 1];
        const parsed = raw !== undefined ? Number.parseInt(raw, 10) : Number.NaN;
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
          console.error("用法：nova serve [--port 1-65535]");
          process.exitCode = 2;
          return;
        }
        port = parsed;
      }
      serve(port);
      return;
    }
    case "skill":
      skillCommand(argv.slice(1));
      return;
    default:
      console.error(`未知命令：${cmd}\n`);
      printHelp();
      process.exitCode = 2;
  }
}

main(process.argv.slice(2)).catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
