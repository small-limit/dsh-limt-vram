export const COMMAND_NAME = 'vram'
export const USAGE = '用法：/vram [status|clean|start|stop|logs [行数]|threshold [vram|ram <百分比>]]'

const SUBCOMMANDS = new Set(['status', 'clean', 'threshold', 'start', 'stop', 'logs'])

export function parseVramInput(rawInput = '') {
  const parts = String(rawInput ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return { sub: 'status', args: [] }
  return { sub: parts[0].toLowerCase(), args: parts.slice(1) }
}

export function createVramCommand(manager) {
  return {
    name: COMMAND_NAME,
    description: 'ComfyUI 显存/内存守护：状态、安全清理、阈值、启停、日志',
    input: { hint: '[status|clean|start|stop|logs [行数]|threshold [vram|ram <百分比>]]' },
    async handler({ rawInput } = {}) {
      const { sub, args } = parseVramInput(rawInput)
      if (!SUBCOMMANDS.has(sub)) {
        return { kind: 'error', text: `${USAGE}\n未知子命令：${sub}` }
      }
      try {
        const result = await manager[sub](args)
        return { kind: result.ok ? 'success' : 'error', text: result.text }
      } catch (error) {
        return { kind: 'error', text: `/vram ${sub} 失败：${error?.message ?? String(error)}` }
      }
    },
  }
}
