export const API_PREFIX = '/api/dsh-limt-vram'
const ACTIONS = new Set(['start', 'stop', 'clean', 'threshold'])
const MAX_BODY_BYTES = 16 * 1024

function json(status, body) {
  return { status, body }
}

async function performAction(manager, body) {
  const action = typeof body?.action === 'string' ? body.action : ''
  if (!ACTIONS.has(action)) {
    return json(400, { ok: false, text: `不支持的操作：${action || '（空）'}` })
  }
  try {
    if (action === 'threshold') {
      const vram = Number(body.vram)
      const ram = Number(body.ram)
      if (!Number.isFinite(vram) || !Number.isFinite(ram)) {
        return json(400, { ok: false, text: '阈值必须是数字。' })
      }
      return json(200, await manager.threshold([String(vram), String(ram)]))
    }
    return json(200, await manager[action]())
  } catch (error) {
    return json(500, { ok: false, text: `${action} 失败：${error?.message ?? String(error)}` })
  }
}

/** Transport-free router, also used by API tests. */
export async function handleApi(manager, { method = 'GET', path = '/', body = {} } = {}) {
  const pathname = String(path).split('?')[0].replace(/\/+$/, '') || '/'
  if (method === 'GET' && pathname === '/status') {
    try {
      return json(200, await manager.overview())
    } catch (error) {
      return json(500, { ok: false, text: `读取状态失败：${error?.message ?? String(error)}` })
    }
  }
  if (method === 'POST' && pathname === '/action') {
    return performAction(manager, body)
  }
  if (pathname === '/status' || pathname === '/action') {
    return json(405, { ok: false, text: 'Method not allowed' })
  }
  return json(404, { ok: false, text: 'Not found' })
}

async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += data.length
    if (size > MAX_BODY_BYTES) {
      const error = new Error('请求体过大')
      error.statusCode = 413
      throw error
    }
    chunks.push(data)
  }
  if (size === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    const error = new Error('请求体不是合法的 JSON')
    error.statusCode = 400
    throw error
  }
}

/** Node request handler for the host webServer. Authentication belongs to the host. */
export function createVramApi(manager) {
  return async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost')
      const path = url.pathname.startsWith(API_PREFIX) ? url.pathname.slice(API_PREFIX.length) : url.pathname
      const method = String(req.method || 'GET').toUpperCase()
      let body = {}
      if (method === 'POST') body = await readJson(req)
      const answer = await handleApi(manager, { method, path, body })
      const payload = JSON.stringify(answer.body)
      res.statusCode = answer.status
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.setHeader('Cache-Control', 'no-store')
      res.end(payload)
    } catch (error) {
      const status = Number.isInteger(error?.statusCode) ? error.statusCode : 500
      if (!res.headersSent) {
        res.statusCode = status
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store')
      }
      res.end(JSON.stringify({ ok: false, text: error?.message ?? String(error) }))
    }
  }
}
