import * as vscode from 'vscode';
import { ChildProcess, spawn } from 'child_process';
import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import { EngineStatus } from './messages';

const HEALTH_INTERVAL_MS = 2000;
const HEALTH_TIMEOUT_MS = 1500;
const HEALTH_FAIL_LIMIT = 5; // 连续失败次数达到后判定引擎死亡并重启
const MAX_AUTO_RESTARTS = 5;
const RESTART_BACKOFF_MS = [1000, 2000, 4000, 8000, 16000];

/**
 * DSH 引擎（desktop-host）子进程托管。
 *
 * 职责：解析引擎路径 -> 拉起 -> 健康检查 -> 挂了自动重启（退避+上限）->
 * 状态上报（状态栏灯 + Webview）。找不到引擎或起不来时明确报错，
 * 绝不假装运行（对应现行故障：界面装死、发送无反馈）。
 */
export class EngineManager implements vscode.Disposable {
  private proc: ChildProcess | undefined;
  private healthTimer: NodeJS.Timeout | undefined;
  private restartTimer: NodeJS.Timeout | undefined;
  private healthFails = 0;
  private restartCount = 0;
  private disposed = false;
  private status: EngineStatus;

  private readonly _onStatusChange = new vscode.EventEmitter<EngineStatus>();
  readonly onStatusChange = this._onStatusChange.event;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly log: vscode.OutputChannel,
  ) {
    this.status = {
      state: 'stopped',
      localMode: this.localMode(),
      restartCount: 0,
    };
  }

  get currentStatus(): EngineStatus {
    return this.status;
  }

  private cfg<T>(key: string, fallback: T): T {
    return vscode.workspace.getConfiguration('dsh').get<T>(key, fallback);
  }

  private localMode(): boolean {
    return this.cfg<boolean>('localMode', true);
  }

  private port(): number {
    return this.cfg<number>('enginePort', 57323);
  }

  streamBaseUrl(): string {
    return `http://127.0.0.1:${this.port()}`;
  }

  /**
   * 解析引擎可执行文件，顺序：
   * 1. 配置 dsh.engineCommand
   * 2. 环境变量 DSH_ENGINE_PATH
   * 3. 扩展内置 engine/ 目录（打包时随 .vsix 分发）
   * 找不到返回 undefined，由调用方明确报错。
   */
  private resolveEngineCommand(): string | undefined {
    const configured = this.cfg<string>('engineCommand', '').trim();
    if (configured) {
      return fs.existsSync(configured) ? configured : undefined;
    }
    const fromEnv = process.env.DSH_ENGINE_PATH?.trim();
    if (fromEnv && fs.existsSync(fromEnv)) {
      return fromEnv;
    }
    const bundledNames =
      process.platform === 'win32'
        ? ['desktop-host.exe', 'dsh-engine.exe']
        : ['desktop-host', 'dsh-engine'];
    for (const name of bundledNames) {
      const candidate = path.join(this.extensionUri.fsPath, 'engine', name);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
    return undefined;
  }

  private setStatus(patch: Partial<EngineStatus>): void {
    this.status = { ...this.status, ...patch, localMode: this.localMode() };
    this._onStatusChange.fire(this.status);
  }

  /** 启动引擎。已在运行/启动中则直接返回当前状态。 */
  async start(): Promise<EngineStatus> {
    if (this.proc && !this.proc.killed) {
      return this.status;
    }
    const command = this.resolveEngineCommand();
    if (!command) {
      const error =
        '找不到 DSH 引擎（desktop-host）。请在设置 dsh.engineCommand 填引擎路径，' +
        '或设置环境变量 DSH_ENGINE_PATH，或把引擎放进扩展 engine/ 目录。';
      this.log.appendLine(`[engine] ${error}`);
      this.setStatus({ state: 'error', error, streamBaseUrl: undefined });
      return this.status;
    }

    const args = this.cfg<string[]>('engineArgs', []);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      DSH_ENGINE_PORT: String(this.port()),
      // 本地模式：跳过云账号校验直接进主界面（修 face 卡 onboarding）。
      ...(this.localMode()
        ? { DSH_LOCAL_MODE: '1', NOVA_DEV_TRUST: '1' }
        : {}),
    };

    this.log.appendLine(`[engine] 启动: ${command} ${args.join(' ')}`);
    this.setStatus({ state: 'starting', error: undefined, streamBaseUrl: undefined });

    try {
      this.proc = spawn(command, args, {
        env,
        cwd: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      const error = `引擎启动失败: ${err instanceof Error ? err.message : String(err)}`;
      this.log.appendLine(`[engine] ${error}`);
      this.setStatus({ state: 'error', error });
      this.scheduleRestart();
      return this.status;
    }

    const proc = this.proc;
    proc.stdout?.on('data', (d: Buffer) =>
      this.log.append(`[engine] ${d.toString()}`),
    );
    proc.stderr?.on('data', (d: Buffer) =>
      this.log.append(`[engine:err] ${d.toString()}`),
    );
    proc.on('error', (err) => {
      this.log.appendLine(`[engine] 进程错误: ${err.message}`);
      if (this.proc === proc) {
        this.proc = undefined;
        this.setStatus({ state: 'error', error: `引擎进程错误: ${err.message}` });
        this.scheduleRestart();
      }
    });
    proc.on('exit', (code, signal) => {
      this.log.appendLine(`[engine] 退出 code=${code} signal=${signal}`);
      if (this.proc === proc) {
        this.proc = undefined;
        this.stopHealthCheck();
        if (!this.disposed) {
          this.setStatus({
            state: 'error',
            error: `引擎已退出（code=${code ?? signal ?? '未知'}），见输出日志 DSH Engine。`,
            streamBaseUrl: undefined,
          });
          this.scheduleRestart();
        }
      }
    });

    this.healthFails = 0;
    this.startHealthCheck();
    return this.status;
  }

  /** 手动重启：清零自动重启计数，杀旧进程后重新拉起。 */
  async restart(): Promise<EngineStatus> {
    this.restartCount = 0;
    this.setStatus({ restartCount: 0 });
    await this.stop();
    return this.start();
  }

  async stop(): Promise<void> {
    this.stopHealthCheck();
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = undefined;
    }
    const proc = this.proc;
    this.proc = undefined;
    if (proc && !proc.killed) {
      proc.kill();
      // 给引擎 3 秒优雅退出，超时强杀。
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            proc.kill('SIGKILL');
          } catch {
            /* 已退出 */
          }
          resolve();
        }, 3000);
        proc.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    if (!this.disposed) {
      this.setStatus({ state: 'stopped', streamBaseUrl: undefined, error: undefined });
    }
  }

  private scheduleRestart(): void {
    if (this.disposed || !this.cfg<boolean>('autoRestartEngine', true)) {
      return;
    }
    if (this.restartCount >= MAX_AUTO_RESTARTS) {
      const error = `引擎自动重启已达上限（${MAX_AUTO_RESTARTS} 次），请查看日志后手动重启。`;
      this.log.appendLine(`[engine] ${error}`);
      this.setStatus({ state: 'error', error });
      return;
    }
    const delay =
      RESTART_BACKOFF_MS[Math.min(this.restartCount, RESTART_BACKOFF_MS.length - 1)];
    this.restartCount += 1;
    this.setStatus({ restartCount: this.restartCount });
    this.log.appendLine(
      `[engine] ${delay}ms 后自动重启（第 ${this.restartCount}/${MAX_AUTO_RESTARTS} 次）`,
    );
    this.restartTimer = setTimeout(() => {
      void this.start();
    }, delay);
  }

  private startHealthCheck(): void {
    this.stopHealthCheck();
    const tick = async (): Promise<void> => {
      const ok = await this.checkHealth();
      if (this.disposed || !this.proc) {
        return;
      }
      if (ok) {
        this.healthFails = 0;
        if (this.status.state !== 'running') {
          this.log.appendLine(`[engine] 健康检查通过: ${this.streamBaseUrl()}`);
          this.setStatus({ state: 'running', streamBaseUrl: this.streamBaseUrl(), error: undefined });
        }
      } else {
        this.healthFails += 1;
        this.log.appendLine(
          `[engine] 健康检查失败 ${this.healthFails}/${HEALTH_FAIL_LIMIT}`,
        );
        if (this.healthFails >= HEALTH_FAIL_LIMIT) {
          this.log.appendLine('[engine] 健康检查连续失败，判定引擎死亡，重启。');
          const proc = this.proc;
          this.proc = undefined;
          this.stopHealthCheck();
          proc?.kill('SIGKILL');
          this.setStatus({
            state: 'error',
            error: '引擎健康检查连续失败，已强制重启。',
            streamBaseUrl: undefined,
          });
          this.scheduleRestart();
          return;
        }
      }
      this.healthTimer = setTimeout(() => void tick(), HEALTH_INTERVAL_MS);
    };
    this.healthTimer = setTimeout(() => void tick(), HEALTH_INTERVAL_MS);
  }

  private stopHealthCheck(): void {
    if (this.healthTimer) {
      clearTimeout(this.healthTimer);
      this.healthTimer = undefined;
    }
  }

  private checkHealth(): Promise<boolean> {
    const healthPath = this.cfg<string>('engineHealthPath', '/health');
    return new Promise((resolve) => {
      const req = http.get(
        { host: '127.0.0.1', port: this.port(), path: healthPath, timeout: HEALTH_TIMEOUT_MS },
        (res) => {
          res.resume();
          resolve((res.statusCode ?? 500) >= 200 && (res.statusCode ?? 500) < 300);
        },
      );
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
      req.on('error', () => resolve(false));
    });
  }

  dispose(): void {
    this.disposed = true;
    void this.stop();
    this._onStatusChange.dispose();
  }
}
