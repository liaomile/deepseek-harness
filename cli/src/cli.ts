#!/usr/bin/env node
/**
 * nova — Agent + CLI 生态入口
 *
 * 引擎：真实 DSH（@deepseek-ai/dsh 官方 CLI）。nova 只做适配层：
 *   nova serve [--port N]  委托 `dsh web --port N --no-open`，托管真实 DSH 界面
 *   nova run <task>        委托 `dsh headless <task>`，一次性执行并打印答案
 *   nova                   同 serve（DSH 为唯一界面宿主，打开浏览器即主界面）
 *   nova skill list        列出已安装技能（读技能清单文件）
 *   nova skill install <name> 安装技能（占位，待技能市场）
 *   nova --help / --version
 *
 * dsh 二进制解析顺序：$NOVA_DSH_BIN → ~/.nova/engine/node_modules/.bin/dsh
 * → 本仓库旁 .dsh-engine → PATH 上的 dsh。找不到时明确报错并给出安装命令。
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const VERSION = "0.2.0";
const DEFAULT_PORT = 18789;

interface SkillEntry {
  name: string;
  version?: string;
  description?: string;
}

function resolveDshBin(): string | null {
  const fromEnv = process.env["NOVA_DSH_BIN"];
  if (fromEnv !== undefined && fromEnv !== "" && existsSync(fromEnv)) return fromEnv;
  const candidates = [
    join(homedir(), ".nova", "engine", "node_modules", ".bin", "dsh"),
    join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".dsh-engine", "node_modules", ".bin", "dsh"),
    join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".dsh-engine", "node_modules", ".bin", "dsh"),
    join(process.cwd(), ".dsh-engine", "node_modules", ".bin", "dsh"),
  ];
  for (const c of candidates) if (existsSync(c)) return c;
  const which = spawnSync(process.platform === "win32" ? "where" : "which", ["dsh"], {
    encoding: "utf8",
  });
  if (which.status === 0) {
    const first = which.stdout.split(/\r?\n/)[0]?.trim();
    if (first !== undefined && first !== "") return first;
  }
  return null;
}

function requireDsh(): string {
  const bin = resolveDshBin();
  if (bin === null) {
    console.error(
      "未找到 DSH 引擎（dsh 命令）。安装方式：\n" +
        "  mkdir -p ~/.nova/engine && cd ~/.nova/engine && npm init -y && npm install @deepseek-ai/dsh\n" +
        "或设置环境变量 NOVA_DSH_BIN 指向 dsh 可执行文件。",
    );
    process.exit(1);
  }
  return bin;
}

function delegate(args: string[]): void {
  const bin = requireDsh();
  const child = spawn(bin, args, { stdio: "inherit", env: process.env });
  const forward = (signal: NodeJS.Signals): void => {
    child.kill(signal);
  };
  process.on("SIGINT", forward);
  process.on("SIGTERM", forward);
  child.on("error", (err) => {
    console.error(`DSH 引擎启动失败：${err.message}`);
    process.exit(1);
  });
  child.on("exit", (code, signal) => {
    process.exit(signal !== null ? 1 : (code ?? 1));
  });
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
      Array.isArray((parsed as { skills: unknown }).skills)
    ) {
      return ((parsed as { skills: unknown[] }).skills).filter(
        (s): s is SkillEntry =>
          typeof s === "object" && s !== null && typeof (s as SkillEntry).name === "string",
      );
    }
    return [];
  } catch {
    console.error(`技能清单解析失败：${path}`);
    return [];
  }
}

function printHelp(): void {
  console.log(`nova ${VERSION} — DSH Agent CLI（引擎：@deepseek-ai/dsh）

用法：
  nova                      启动 DSH 界面服务（同 serve）
  nova serve [--port N]     托管真实 DSH 界面（默认端口 ${DEFAULT_PORT}）
  nova run <task>           一次性执行任务，打印答案后退出
  nova skill list           列出已安装技能
  nova skill install <name> 安装技能
  nova --help               显示帮助
  nova --version            显示版本`);
}

function parsePort(argv: string[]): number {
  const idx = argv.indexOf("--port");
  if (idx === -1) return DEFAULT_PORT;
  const raw = argv[idx + 1];
  const parsed = raw !== undefined ? Number.parseInt(raw, 10) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    console.error("用法：nova serve [--port 1-65535]");
    process.exit(2);
  }
  return parsed;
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
    console.log(`[占位] 技能「${name}」安装通道待技能市场上线。`);
    return;
  }
  console.error("用法：nova skill <list|install>");
  process.exitCode = 2;
}

function main(argv: string[]): void {
  const cmd = argv[0];
  if (cmd === undefined || cmd === "serve") {
    const port = parsePort(argv.slice(1));
    console.log(`nova serve → DSH 引擎（端口 ${port}，Ctrl+C 退出）`);
    delegate(["web", "--port", String(port), "--no-open"]);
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
    case "run": {
      const task = argv.slice(1).join(" ").trim();
      if (task === "") {
        console.error("用法：nova run <task>");
        process.exitCode = 2;
        return;
      }
      delegate(["headless", task]);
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

main(process.argv.slice(2));
