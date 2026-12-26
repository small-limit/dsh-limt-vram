import { execFile, spawn } from 'node:child_process'
import {
  closeSync, existsSync, mkdirSync, openSync, readFileSync,
  renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_PACKAGE_ROOT = resolve(HERE, '..')
const DEFAULT_SETTINGS = Object.freeze({
  comfyUrl: 'http://127.0.0.1:8188',
  gpuIndex: 0,
  vramThresholdPct: 90,
  ramThresholdPct: 90,
  intervalS: 2,
})

function defaultStateDir(env) {
  return env.DSH_LIMT_VRAM_HOME || join(env.DSH_HOME || join(homedir(), '.dsh'), 'limt-vram')
}

function positivePid(pid) {
  return Number.isInteger(pid) && pid > 0
}

function readJson(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return fallback
  }
}

function atomicWrite(path, text) {
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, text, 'utf8')
  renameSync(tmp, path)
}

function tailText(text, maxChars = 5000) {
  const clean = String(text ?? '').trim()
  return clean.length <= maxChars ? clean : `…${clean.slice(-maxChars)}`
}

function mibOrNull(value) {
  return value === 'n/a' ? null : Number(value)
}

/** Turn the guard's human-readable SAMPLE log line into numbers for the UI. */
export function parseGuardSnapshot(output = '') {
  const lines = String(output ?? '').split(/\r?\n/)
  const pattern = /\bSAMPLE vram=([\d.]+|n\/a)(?:MiB)?\/([\d.]+|n\/a)(?:MiB)? \(([\d.]+)%\) ram=([\d.]+|n\/a)(?:MiB)?\/([\d.]+|n\/a)(?:MiB)? \(([\d.]+)%\) comfy=(idle|busy|unreachable) running=(\d+) pending=(\d+) pids=([^ ]+) comfy_vram=([\d.]+|n\/a)(?:MiB)? other_gpu=([\d.]+|n\/a)(?:MiB)? comfy_rss=([\d.]+|n\/a)(?:MiB)?/
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const match = lines[index].match(pattern)
    if (!match) continue
    const stamp = lines[index].match(/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})/)
    return {
      capturedAt: stamp ? stamp[1].replace(' ', 'T') : null,
      vramUsedMiB: mibOrNull(match[1]),
      vramTotalMiB: mibOrNull(match[2]),
      vramPct: Number(match[3]),
      ramUsedMiB: mibOrNull(match[4]),
      ramTotalMiB: mibOrNull(match[5]),
      ramPct: Number(match[6]),
      comfy: match[7],
      running: Number(match[8]),
      pending: Number(match[9]),
      pids: match[10] === 'none' ? [] : match[10].split(',').map(Number).filter(Number.isFinite),
      comfyVramMiB: mibOrNull(match[11]),
      otherGpuMiB: mibOrNull(match[12]),
      comfyRssMiB: mibOrNull(match[13]),
    }
  }
  return null
}

export class VramManager {
  constructor({
    packageRoot = DEFAULT_PACKAGE_ROOT,
    stateDir,
    env = process.env,
    spawnImpl = spawn,
    execFileImpl = execFile,
    isPidAlive = pid => {
      try { process.kill(pid, 0); return true } catch (error) { return error?.code === 'EPERM' }
    },
  } = {}) {
    this.packageRoot = packageRoot
    this.env = env
    this.stateDir = stateDir || defaultStateDir(env)
    this.spawnImpl = spawnImpl
    this.execFileImpl = execFileImpl
    this.isPidAlive = isPidAlive
    this.python = env.DSH_LIMT_VRAM_PYTHON || 'python'
    this.script = join(packageRoot, 'vram_guard.py')
    this.settingsPath = join(this.stateDir, 'settings.json')
    this.pidPath = join(this.stateDir, 'guard.pid.json')
    this.stopPath = join(this.stateDir, 'guard.stop')
    this.logPath = join(this.stateDir, 'guard.log')
  }

  settings() {
    const saved = readJson(this.settingsPath, {})
    const result = { ...DEFAULT_SETTINGS, comfyUrl: this.env.DSH_LIMT_VRAM_COMFY_URL || DEFAULT_SETTINGS.comfyUrl }
    for (const key of ['vramThresholdPct', 'ramThresholdPct']) {
      if (Number.isFinite(saved[key]) && saved[key] > 0 && saved[key] <= 100) result[key] = saved[key]
    }
    if (Number.isFinite(saved.intervalS) && saved.intervalS > 0) result.intervalS = saved.intervalS
    if (Number.isInteger(saved.gpuIndex) && saved.gpuIndex >= 0) result.gpuIndex = saved.gpuIndex
    if (typeof saved.comfyUrl === 'string' && /^https?:\/\//.test(saved.comfyUrl)) result.comfyUrl = saved.comfyUrl
    return result
  }

  ensureDir() {
    mkdirSync(this.stateDir, { recursive: true })
  }

  async threshold(args = []) {
    const current = this.settings()
    if (args.length === 0) {
      return { ok: true, text: `当前阈值：VRAM ${current.vramThresholdPct}% · RAM ${current.ramThresholdPct}%\n用法：/vram threshold vram 85 | ram 80 | 85 80` }
    }
    const next = { ...current }
    let rawPair
    if (args.length === 2 && !['vram', 'ram'].includes(args[0].toLowerCase())) {
      const first = Number(args[0])
      const second = Number(args[1])
      if (Number.isFinite(first) && Number.isFinite(second)) rawPair = { vram: first, ram: second }
    } else if (args.length === 2) {
      const key = args[0].toLowerCase()
      const value = Number(args[1])
      if (key === 'vram') rawPair = { vram: value }
      if (key === 'ram') rawPair = { ram: value }
    }
    if (!rawPair) return { ok: false, text: `阈值参数无效：${args.join(' ')}\n用法：/vram threshold vram 85 | ram 80 | 85 80` }
    for (const [key, value] of Object.entries(rawPair)) {
      if (!Number.isFinite(value) || value <= 0 || value > 100) {
        return { ok: false, text: `阈值必须在 (0, 100] 内：${key}=${value}` }
      }
      next[key === 'vram' ? 'vramThresholdPct' : 'ramThresholdPct'] = value
    }
    this.ensureDir()
    atomicWrite(this.settingsPath, JSON.stringify(next, null, 2))
    const running = this.daemon()
    const note = running.alive
      ? '\n守护进程仍在运行：/vram stop，待其退出后再 /vram start 应用新阈值。'
      : ''
    return { ok: true, text: `已保存：VRAM ${next.vramThresholdPct}% · RAM ${next.ramThresholdPct}%${note}` }
  }

  daemon() {
    const state = readJson(this.pidPath, null)
    const pid = positivePid(state?.pid) ? state.pid : null
    const alive = Boolean(pid && this.isPidAlive(pid))
    if (!alive && state) {
      try { rmSync(this.pidPath, { force: true }) } catch { /* best effort */ }
    }
    const stopRequested = alive && existsSync(this.stopPath)
    return { state, pid, alive, stopRequested }
  }

  baseArgs(settings) {
    return [
      this.script,
      '--comfy-url', settings.comfyUrl,
      '--gpu-index', String(settings.gpuIndex),
      '--vram-threshold', String(settings.vramThresholdPct),
      '--ram-threshold', String(settings.ramThresholdPct),
    ]
  }

  async start() {
    this.ensureDir()
    const running = this.daemon()
    if (running.alive) {
      return {
        ok: true,
        already: true,
        text: `守护已在运行：pid=${running.pid}${running.stopRequested ? '（正在停止，请稍后重试 start）' : ''}`,
      }
    }
    rmSync(this.stopPath, { force: true })
    try {
      if (statSync(this.logPath).size > 4 * 1024 * 1024) renameSync(this.logPath, `${this.logPath}.1`)
    } catch { /* no log yet */ }
    const settings = this.settings()
    const args = [...this.baseArgs(settings), '--interval', String(settings.intervalS), '--stop-file', this.stopPath]
    const fd = openSync(this.logPath, 'a')
    let child
    try {
      child = this.spawnImpl(this.python, args, {
        detached: true,
        windowsHide: true,
        stdio: ['ignore', fd, fd],
        env: { ...this.env, PYTHONUNBUFFERED: '1' },
      })
      const pid = await new Promise((resolvePid, reject) => {
        child.once('error', reject)
        child.once('spawn', () => resolvePid(child.pid))
      })
      child.unref()
      if (!positivePid(pid)) throw new Error(`spawn returned invalid pid ${pid}`)
      const state = {
        pid,
        startedAt: new Date().toISOString(),
        comfyUrl: settings.comfyUrl,
        gpuIndex: settings.gpuIndex,
        vramThresholdPct: settings.vramThresholdPct,
        ramThresholdPct: settings.ramThresholdPct,
        script: this.script,
        logPath: this.logPath,
      }
      atomicWrite(this.pidPath, JSON.stringify(state, null, 2))
      return { ok: true, pid, text: `守护已启动：pid=${pid} · VRAM ${settings.vramThresholdPct}% · RAM ${settings.ramThresholdPct}%\n日志：${this.logPath}\nDSH 退出不会主动结束该进程；/vram stop 为协作式退出。` }
    } catch (error) {
      return { ok: false, text: `启动失败：${error?.message ?? String(error)}\n请检查 ${this.python} 与 ${this.script}；日志：${this.logPath}` }
    } finally {
      try { closeSync(fd) } catch { /* already closed */ }
    }
  }

  async stop() {
    const running = this.daemon()
    if (!running.alive) {
      return { ok: true, text: '守护未运行。' }
    }
    this.ensureDir()
    writeFileSync(this.stopPath, `requested ${new Date().toISOString()}\n`, 'utf8')
    return {
      ok: true,
      text: `已写入协作式停止标记（pid=${running.pid}）。守护会在当前检查/等待结束前退出；不会终止 ComfyUI，也不会向任意进程发送 kill。`,
    }
  }

  execGuard(args, timeout = 30000) {
    return new Promise(resolveResult => {
      let done = false
      const finish = value => { if (!done) { done = true; resolveResult(value) } }
      try {
        this.execFileImpl(this.python, args, {
          timeout,
          windowsHide: true,
          encoding: 'utf8',
          maxBuffer: 2 * 1024 * 1024,
          env: { ...this.env, PYTHONUNBUFFERED: '1' },
        }, (error, stdout = '', stderr = '') => {
          if (error) {
            finish({ code: typeof error.code === 'number' ? error.code : 1, stdout: String(stdout), stderr: String(stderr), error })
          } else {
            finish({ code: 0, stdout: String(stdout), stderr: String(stderr) })
          }
        })
      } catch (error) {
        finish({ code: 1, stdout: '', stderr: '', error })
      }
    })
  }

  async status() {
    const settings = this.settings()
    const running = this.daemon()
    const daemonLine = running.alive
      ? `运行中 pid=${running.pid}${running.stopRequested ? '（正在停止）' : ''}`
      : '未运行'
    const args = [...this.baseArgs(settings), '--dry-run']
    const result = await this.execGuard(args, 30000)
    const output = tailText([result.stdout, result.stderr].filter(Boolean).join('\n'))
    const header = [
      `守护：${daemonLine}`,
      `阈值：VRAM ${settings.vramThresholdPct}% · RAM ${settings.ramThresholdPct}% · 间隔 ${settings.intervalS}s`,
      `ComfyUI：${settings.comfyUrl} · GPU ${settings.gpuIndex}`,
      `日志：${this.logPath}`,
    ].join('\n')
    if (result.code !== 0) {
      const reason = result.error?.code === 'ENOENT'
        ? `找不到 Python 可执行文件：${this.python}`
        : (result.error?.message || '显存/内存探针未成功')
      return { ok: false, text: `${header}\n快照失败：${reason}${output ? `\n${output}` : ''}` }
    }
    return { ok: true, text: `${header}\n当前快照（只读 dry-run，不发送清理请求）：\n${output || '（无输出）'}` }
  }

  /** The same read-only probe as status(), with structured data for the panel. */
  async overview() {
    const probe = await this.status()
    const settings = this.settings()
    const running = this.daemon()
    return {
      ok: probe.ok,
      text: probe.text,
      snapshot: parseGuardSnapshot(probe.text),
      settings: {
        comfyUrl: settings.comfyUrl,
        gpuIndex: settings.gpuIndex,
        vramThresholdPct: settings.vramThresholdPct,
        ramThresholdPct: settings.ramThresholdPct,
        intervalS: settings.intervalS,
      },
      daemon: {
        alive: running.alive,
        pid: running.pid,
        stopRequested: running.stopRequested,
        startedAt: running.state?.startedAt ?? null,
      },
      logPath: this.logPath,
      logTail: this.logTail(60),
      checkedAt: new Date().toISOString(),
    }
  }

  logTail(count = 60) {
    let text
    try { text = readFileSync(this.logPath, 'utf8') } catch { return '' }
    const lines = text.replace(/\r\n/g, '\n').trimEnd().split('\n')
    return lines.slice(-Math.max(1, Math.min(200, Number(count) || 60))).join('\n')
  }

  async clean() {
    const settings = this.settings()
    // Manual clean relaxes only the pressure/grace gates. The core still requires
    // GET /queue to confirm idle, material ComfyUI ownership, and re-checks before POST.
    const args = [
      this.script, '--once', '--comfy-url', settings.comfyUrl,
      '--gpu-index', String(settings.gpuIndex),
      '--vram-threshold', '0.01', '--ram-threshold', '0.01',
      '--interval', '0.05', '--cooldown', '0', '--idle-grace', '0',
    ]
    const result = await this.execGuard(args, 40000)
    const output = tailText([result.stdout, result.stderr].filter(Boolean).join('\n'))
    if (result.code !== 0) {
      const reason = result.error?.code === 'ENOENT' ? `找不到 Python：${this.python}` : (result.error?.message || '检查失败')
      return { ok: false, text: `手动清理未完成：${reason}\n${output}` }
    }
    return { ok: true, text: `手动安全清理（仅 ComfyUI 确认空闲且拥有足够显存/内存归属时才调用原生 /free；不会 kill 进程）：\n${output}` }
  }

  async logs(args = []) {
    let count = 30
    if (args.length > 0) {
      if (args.length !== 1 || !/^\d+$/.test(args[0])) return { ok: false, text: '用法：/vram logs [1-200]' }
      count = Number(args[0])
      if (count < 1 || count > 200) return { ok: false, text: '日志行数须在 1-200。' }
    }
    let text
    try { text = readFileSync(this.logPath, 'utf8') } catch { return { ok: true, text: `暂无守护日志：${this.logPath}` } }
    const lines = text.replace(/\r\n/g, '\n').trimEnd().split('\n')
    return { ok: true, text: `守护日志（末 ${Math.min(count, lines.length)} 行）· ${this.logPath}\n${tailText(lines.slice(-count).join('\n'), 12000)}` }
  }
}
