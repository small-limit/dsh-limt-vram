import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { parseGuardSnapshot } from '../../lib/manager.js'
import { handleApi, createVramApi, API_PREFIX } from '../../lib/api.js'

const SAMPLE = '2026-12-25 20:17:36 INFO SAMPLE vram=1431MiB/12288MiB (11.6%) ram=15891MiB/32611MiB (48.7%) comfy=idle running=0 pending=0 pids=8532,8533 comfy_vram=93MiB other_gpu=2530MiB comfy_rss=287MiB'

function fixtureManager() {
  const calls = []
  const results = {
    start: { ok: true, text: 'started' },
    stop: { ok: true, text: 'stopped' },
    clean: { ok: true, text: 'cleaned' },
    threshold: { ok: true, text: 'saved' },
  }
  return {
    calls,
    async overview() {
      return {
        ok: true, text: 'probe', snapshot: parseGuardSnapshot(SAMPLE),
        settings: { vramThresholdPct: 90, ramThresholdPct: 90 },
        daemon: { alive: false, pid: null, stopRequested: false }, logTail: SAMPLE,
      }
    },
    async start() { calls.push(['start']); return results.start },
    async stop() { calls.push(['stop']); return results.stop },
    async clean() { calls.push(['clean']); return results.clean },
    async threshold(args) { calls.push(['threshold', args]); return results.threshold },
  }
}

test('parseGuardSnapshot reads the plain-text SAMPLE line and handles missing telemetry', () => {
  const snapshot = parseGuardSnapshot(`noise\n${SAMPLE}\n`)
  assert.equal(snapshot.vramPct, 11.6)
  assert.equal(snapshot.ramUsedMiB, 15891)
  assert.equal(snapshot.comfy, 'idle')
  assert.deepEqual(snapshot.pids, [8532, 8533])
  assert.equal(snapshot.comfyVramMiB, 93)
  assert.equal(snapshot.capturedAt, '2026-12-25T20:17:36')
  const missing = parseGuardSnapshot('2026-12-25 20:17:36 INFO SAMPLE vram=n/a/n/a (0.0%) ram=n/a/n/a (0.0%) comfy=unreachable running=0 pending=0 pids=none comfy_vram=n/aMiB other_gpu=n/aMiB comfy_rss=n/aMiB')
  assert.equal(missing.vramUsedMiB, null)
  assert.deepEqual(missing.pids, [])
  assert.equal(missing.comfy, 'unreachable')
  assert.equal(parseGuardSnapshot('no sample yet'), null)
})

test('GET /status returns overview and POST /action forwards only the allowlisted operations', async () => {
  const manager = fixtureManager()
  const status = await handleApi(manager, { method: 'GET', path: '/status' })
  assert.equal(status.status, 200)
  assert.equal(status.body.snapshot.vramPct, 11.6)
  for (const action of ['start', 'stop', 'clean']) {
    const answer = await handleApi(manager, { method: 'POST', path: '/action', body: { action } })
    assert.equal(answer.status, 200)
    assert.equal(answer.body.ok, true)
    assert.deepEqual(manager.calls.at(-1), [action])
  }
  const threshold = await handleApi(manager, { method: 'POST', path: '/action', body: { action: 'threshold', vram: 85, ram: 80 } })
  assert.equal(threshold.body.ok, true)
  assert.deepEqual(manager.calls.at(-1), ['threshold', ['85', '80']])
})

test('API rejects unknown mutations, malformed thresholds, wrong methods and unknown paths', async () => {
  const manager = fixtureManager()
  const unknown = await handleApi(manager, { method: 'POST', path: '/action', body: { action: 'kill' } })
  assert.equal(unknown.status, 400)
  assert.equal(unknown.body.ok, false)
  const nan = await handleApi(manager, { method: 'POST', path: '/action', body: { action: 'threshold', vram: 'x', ram: 80 } })
  assert.equal(nan.status, 400)
  assert.equal((await handleApi(manager, { method: 'GET', path: '/action' })).status, 405)
  assert.equal((await handleApi(manager, { method: 'GET', path: '/nope' })).status, 404)
  assert.equal(manager.calls.length, 0)
})

test('API maps thrown manager failures to JSON errors', async () => {
  const manager = {
    async overview() { throw new Error('boom') },
    async start() { throw new Error('cannot spawn') },
  }
  const status = await handleApi(manager, { method: 'GET', path: '/status' })
  assert.equal(status.status, 500)
  assert.match(status.body.text, /boom/)
  const action = await handleApi(manager, { method: 'POST', path: '/action', body: { action: 'start' } })
  assert.equal(action.status, 500)
  assert.match(action.body.text, /cannot spawn/)
})

test('Web handler strips its prefix, parses the body and emits cache-safe JSON', async () => {
  const manager = fixtureManager()
  const handler = createVramApi(manager)
  const req = Readable.from([Buffer.from(JSON.stringify({ action: 'threshold', vram: 87, ram: 81 }))])
  req.method = 'POST'
  req.url = `${API_PREFIX}/action?from=panel`
  const headers = {}
  let payload = ''
  const res = {
    statusCode: 0, headersSent: false,
    setHeader(name, value) { headers[name.toLowerCase()] = value },
    end(value) { payload = value },
  }
  await handler(req, res)
  assert.equal(res.statusCode, 200)
  assert.equal(headers['cache-control'], 'no-store')
  assert.match(headers['content-type'], /application\/json/)
  assert.equal(JSON.parse(payload).ok, true)
  assert.deepEqual(manager.calls, [['threshold', ['87', '81']]])
})
