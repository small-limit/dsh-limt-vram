import { createVramCommand } from './command.js'
import { VramManager } from './manager.js'
import { API_PREFIX, createVramApi } from './api.js'

export const name = 'dsh-limt-vram'
export const inject = ['commands']

export function apply(ctx, config = {}) {
  const manager = new VramManager({ stateDir: config.stateDir })
  ctx.effect(() => ctx.commands.register(createVramCommand(manager)))
  // The UI works without this optional route; when the host exposes webServer,
  // both the slash command and the panel share the same manager.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], scoped => {
      const webServer = scoped.get ? scoped.get('webServer') : scoped.webServer
      if (!webServer || typeof webServer.register !== 'function') return
      scoped.effect(() => webServer.register({
        kind: 'prefix',
        path: API_PREFIX,
        auth: 'required',
        handler: createVramApi(manager),
      }), 'dsh-limt-vram: UI API route')
    })
  }
}
