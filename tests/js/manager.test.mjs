import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { VramManager } from '../../lib/manager.js'

function fixture(overrides = {}) {
  const stateDir = mkdtempSync(join(tmpdir(), 'dsh-limt-vram-'))
  const manager = new VramManager({
    stateDir,
    packageRoot: 'C:/fixture',
    isPidAlive: () => true,
    ...overrides,
  })
  return { manager, stateDir, cleanup: () => rmSync(stateDir, { recursive: true, force: true }) }
}

test('threshold validates and persists values through a fresh manager', async () => {
  const { manager, stateDir, cleanup } = fixture()
  try {
    const result = await manager.threshold(['vram', '85'])
    assert.equal(result.ok, true)
    assert.match(result.text, /85/)
    assert.equal(manager.settings().vramThresholdPct, 85)
    const fresh = new VramManager({ stateDir })
    assert.equal(fresh.settings().vramThresholdPct, 85)
    for (const bad of ['vram 0', 'vram 101', 'ram nope', 'gpu 50', 'vram']) {
      assert.equal((await manager.threshold(bad.split(' '))).ok, false, bad)
    }
    assert.equal((await manager.threshold(['ram', '77.5'])).ok, true)
    assert.equal(manager.settings().vramThresholdPct, 85, 'updating RAM must keep the saved VRAM threshold')
    assert.equal(JSON.parse(readFileSync(join(stateDir, 'settings.json'), 'utf8')).ramThresholdPct, 77.5)
  } finally { cleanup() }
})

test('start spawns detached unbuffered guard and stop only asks it to exit', async () => {
  const spawned = []
  const fakeSpawn = (command, args, options) => {
    const child = new EventEmitter()
    child.pid = 43210
    child.unrefCalled = false
    child.unref = () => { child.unrefCalled = true }
    spawned.push({ child, command, args, options })
    queueMicrotask(() => child.emit('spawn'))
    return child
  }
  const { manager, stateDir, cleanup } = fixture({ spawnImpl: fakeSpawn })
  try {
    const started = await manager.start()
    assert.equal(started.ok, true)
    assert.equal(spawned.length, 1)
    const { child, command, args, options } = spawned[0]
    assert.equal(command, 'python')
    assert.equal(options.detached, true)
    assert.equal(options.windowsHide, true)
    assert.equal(options.env.PYTHONUNBUFFERED, '1')
    assert.equal(child.unrefCalled, true)
    assert.ok(args.includes('--stop-file'))
    assert.ok(!args.includes('--dry-run'))
    assert.match(readFileSync(join(stateDir, 'guard.pid.json'), 'utf8'), /43210/)
    assert.equal((await manager.start()).already, true, 'second start must not spawn a duplicate')
    assert.equal(spawned.length, 1)

    const stopped = await manager.stop()
    assert.equal(stopped.ok, true)
    assert.equal(existsSync(join(stateDir, 'guard.stop')), true)
    assert.equal(spawned.length, 1, 'stop must not spawn or kill processes')
  } finally { cleanup() }
})

test('stop when not running is harmless and clears stale pid state', async () => {
  const { manager, stateDir, cleanup } = fixture({ isPidAlive: () => false })
  try {
    const result = await manager.stop()
    assert.equal(result.ok, true)
    assert.match(result.text, /未运行/)
  } finally { cleanup() }
})

test('logs returns bounded tail without inventing a file', async () => {
  const { manager, stateDir, cleanup } = fixture()
  try {
    assert.match((await manager.logs(['10'])).text, /暂无/)
    const lines = Array.from({ length: 60 }, (_, i) => `line-${i + 1}`).join('\n') + '\n'
    await import('node:fs').then(fs => fs.writeFileSync(join(stateDir, 'guard.log'), lines))
    const tail = await manager.logs(['10'])
    assert.equal(tail.ok, true)
    assert.match(tail.text, /line-60$/)
    assert.doesNotMatch(tail.text, /line-50\b/)
    assert.equal((await manager.logs(['0'])).ok, false)
    assert.equal((await manager.logs(['1000'])).ok, false)
  } finally { cleanup() }
})
