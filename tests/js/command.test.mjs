import assert from 'node:assert/strict'
import test from 'node:test'
import { createVramCommand, parseVramInput, USAGE } from '../../lib/command.js'

test('parseVramInput: empty defaults to status and lowercases subcommand', () => {
  assert.deepEqual(parseVramInput(''), { sub: 'status', args: [] })
  assert.deepEqual(parseVramInput('  STATUS '), { sub: 'status', args: [] })
  assert.deepEqual(parseVramInput('logs 50'), { sub: 'logs', args: ['50'] })
})

test('parseVramInput: threshold keeps its arguments intact', () => {
  assert.deepEqual(parseVramInput(' threshold vram 85 '), {
    sub: 'threshold', args: ['vram', '85'],
  })
})

test('vram command routes every documented subcommand to the manager', async () => {
  const calls = []
  const manager = {}
  for (const method of ['status', 'clean', 'threshold', 'start', 'stop', 'logs']) {
    manager[method] = async (...args) => {
      calls.push([method, ...args])
      return { ok: true, text: `${method}-ok` }
    }
  }
  const command = createVramCommand(manager)
  assert.equal(command.name, 'vram')
  for (const [line, expected] of [
    ['status', 'status-ok'],
    ['clean', 'clean-ok'],
    ['threshold ram 80', 'threshold-ok'],
    ['start', 'start-ok'],
    ['stop', 'stop-ok'],
    ['logs 25', 'logs-ok'],
  ]) {
    const result = await command.handler({ rawInput: ` ${line}` })
    assert.deepEqual(result, { kind: 'success', text: expected })
  }
  assert.deepEqual(calls, [
    ['status', []], ['clean', []], ['threshold', ['ram', '80']],
    ['start', []], ['stop', []], ['logs', ['25']],
  ])
})

test('vram command rejects unknown input and maps manager failures to errors', async () => {
  const manager = {
    status: async () => ({ ok: false, text: 'python missing' }),
  }
  const command = createVramCommand(manager)
  assert.deepEqual(await command.handler({ rawInput: 'explode' }), {
    kind: 'error', text: `${USAGE}\n未知子命令：explode`,
  })
  assert.deepEqual(await command.handler({ rawInput: 'status' }), {
    kind: 'error', text: 'python missing',
  })
})
