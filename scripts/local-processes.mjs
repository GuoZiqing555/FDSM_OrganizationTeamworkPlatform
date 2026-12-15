import { spawn, execFile } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export class StopRequested extends Error {
  constructor() { super('服务已请求停止'); this.name = 'StopRequested'; }
}

export class LocalProcesses {
  constructor(logDir) {
    this.logDir = logDir;
    mkdirSync(logDir, { recursive: true });
    this.children = [];
    this.controller = new AbortController();
    this.stopped = new Promise(resolve => { this.resolveStop = resolve; });
  }
  log(message) {
    appendFileSync(path.join(this.logDir, 'launcher.log'), `${new Date().toISOString()} ${message}\n`);
  }
  requestStop(signal = 'requested') {
    if (this.controller.signal.aborted) return;
    this.log(`停止服务：${signal}`);
    this.controller.abort();
    this.resolveStop({ stopped: true });
  }
  // Retain lifecycle results immediately; exits cannot be missed between startup stages.
  launch(label, file, args, options = {}) {
    if (this.controller.signal.aborted) throw new StopRequested();
    const { echo = false, ...spawnOptions } = options;
    const child = spawn(file, args, { ...spawnOptions, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const logFile = path.join(this.logDir, `${label}.log`);
    const info = { child, label, output: '', logFile, outcome: null };
    this.log(`${label} 启动 PID=${child.pid ?? '未创建'}`);
    for (const [stream, target] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
      stream.setEncoding('utf8');
      stream.on('data', chunk => {
        info.output = (info.output + chunk).slice(-8000);
        appendFileSync(logFile, chunk);
        if (echo) target.write(chunk);
      });
    }
    let spawnError;
    child.once('error', error => { spawnError = error; });
    info.done = new Promise(resolve => child.once('close', (code, signal) => {
      info.outcome = { code, signal, error: spawnError };
      this.log(this.describe(info));
      resolve(info);
    }));
    this.children.push(info);
    return info;
  }
  describe(info) {
    const { code, signal, error } = info.outcome ?? { code: info.child.exitCode, signal: info.child.signalCode };
    const hex = typeof code === 'number' ? ` / 0x${(code >>> 0).toString(16).toUpperCase()}` : '';
    return `${info.label} 退出：退出码 ${code ?? '无'}${hex}，信号 ${signal ?? '无'}${error ? `，${error.message}` : ''}`;
  }
  failure(info) {
    return new Error(`${this.describe(info)}\n${info.output.trim() || '（子进程没有输出）'}\n日志：${this.logDir}`);
  }
  async wait(promise) {
    const result = await Promise.race([promise, this.stopped]);
    if (this.controller.signal.aborted) throw new StopRequested();
    return result;
  }
  async finished(info) {
    await this.wait(info.done);
    if (info.outcome.error || info.outcome.code !== 0) throw this.failure(info);
  }
  async ready(url, info, dependencies = [], timeoutMs = 60000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.controller.signal.aborted) throw new StopRequested();
      for (const watched of [info, ...dependencies]) {
        if (watched.outcome || watched.child.exitCode !== null || watched.child.signalCode !== null) {
          await this.wait(watched.done);
          throw this.failure(watched);
        }
      }
      try {
        const response = await fetch(url, { signal: AbortSignal.any([
          this.controller.signal, AbortSignal.timeout(Math.max(1, Math.min(1500, deadline - Date.now()))),
        ]) });
        const ok = response.ok;
        await response.body?.cancel();
        if (ok) return;
      } catch {}
      await this.wait(delay(Math.min(250, Math.max(1, deadline - Date.now()))));
    }
    throw new Error(`${info.label} 启动超时\n${info.output}\n日志：${this.logDir}`);
  }
  async superviseWeb(api, startWeb, url, {
    maxRestarts = 2, restartDelayMs = 1000, onRestart = console.error, onReady = () => {},
  } = {}) {
    let restarts = 0;
    for (;;) {
      if (api.outcome) throw this.failure(api);
      const web = startWeb();
      try {
        await this.ready(url, web, [api]);
        this.log('Web 就绪');
        onReady(restarts);
        const exited = await this.wait(Promise.race([api.done, web.done]));
        // Windows can deliver Ctrl+C to a child just before the parent.
        await this.wait(delay(150));
        throw this.failure(exited);
      } catch (error) {
        if (this.controller.signal.aborted) throw new StopRequested();
        if (api.outcome || !web.outcome || restarts >= maxRestarts) throw error;
        restarts++;
        const message = `${error.message}\nWeb 将自动重启（${restarts}/${maxRestarts}），API 保持运行。`;
        this.log(message);
        onRestart(message);
        await this.wait(delay(restartDelayMs));
      }
    }
  }
  async stop() {
    this.requestStop();
    for (const info of [...this.children].reverse()) {
      if (info.outcome) continue;
      const child = info.child;
      if (child.exitCode === null && child.signalCode === null && child.pid) {
        // npm/build can own descendants; target only this launcher's process tree.
        if (process.platform === 'win32') {
          await new Promise(resolve => execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'],
            { windowsHide: true, timeout: 5000 }, () => resolve()));
        } else child.kill('SIGTERM');
      }
      const closed = await Promise.race([info.done.then(() => true), delay(2000, false)]);
      if (!closed) {
        child.kill('SIGKILL');
        await Promise.race([info.done, delay(2000)]);
        if (!info.outcome) this.log(`${info.label} 停止超时 PID=${child.pid}`);
      }
    }
  }
}
