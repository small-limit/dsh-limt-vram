import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const CLIENT_SOURCE = readFileSync(new URL('../../lib/client.js', import.meta.url), 'utf8')
const NS = 'dsh-limt-vram'

// A strict in-memory implementation of the published DSH client contracts used
// here: per-locale dictionaries, bind() reading the active locale at call time,
// effect-owned registrations, and declarative service injection.
function createHarness() {
  let registered = null
  let active = 'zh'
  const bound = new Map()
  const effects = []
  const slots = []
  const tabs = []
  const sidebarInjectDeps = []

  function fallbackT(key, params) {
    return String(key).replace(/\{(\w+)\}/g, (match, name) => name in params ? String(params[name]) : match)
  }

  const locale = {
    register(namespace, dictionaries) {
      assert.equal(namespace, NS)
      assert.ok(dictionaries && typeof dictionaries === 'object' && !Array.isArray(dictionaries))
      assert.deepEqual(Object.keys(dictionaries).sort(), ['en', 'zh'])
      for (const dictionary of Object.values(dictionaries)) {
        assert.ok(dictionary && typeof dictionary === 'object' && !Array.isArray(dictionary),
          'each locale must map to a key/string dictionary, not a string')
        for (const value of Object.values(dictionary)) assert.equal(typeof value, 'string')
      }
      assert.equal(registered, null, 'namespace must have a single owner while registered')
      registered = dictionaries
      let disposed = false
      return () => {
        if (disposed) return
        disposed = true
        if (registered === dictionaries) registered = null
      }
    },
    bind(namespace) {
      assert.equal(namespace, NS)
      if (!bound.has(namespace)) {
        bound.set(namespace, (key, params = {}) => {
          const value = registered?.[active]?.[key] ?? registered?.en?.[key]
          return value === undefined ? key : fallbackT(value, params)
        })
      }
      return bound.get(namespace)
    },
  }

  const ctx = {
    locale,
    effect(callback, label) {
      const dispose = callback()
      effects.push({ label, dispose })
      return dispose
    },
    slots: {
      inject(name, callback) {
        const dispose = callback()
        return dispose
      },
      register(descriptor, component) {
        slots.push({ descriptor, component })
        return () => {
          const index = slots.findIndex(entry => entry.descriptor === descriptor)
          if (index >= 0) slots.splice(index, 1)
        }
      },
    },
    inject(dependencies, callback) {
      sidebarInjectDeps.push([...dependencies])
      assert.deepEqual(Array.from(dependencies), ['sidebarRightTabs'])
      const dispose = callback({ sidebarRightTabs: { register(definition) { tabs.push(definition); return () => {} } } })
      return dispose
    },
  }

  return {
    ctx, effects, slots, tabs, sidebarInjectDeps,
    getRegistration: () => registered,
    setLocale(id) { active = id },
  }
}

function loadPlugin() {
  let definition
  const React = {
    createElement() { return null },
    useState() {},
    useEffect() {},
    useCallback(fn) { return fn },
    useRef(value) { return { current: value } },
  }
  const sandbox = {
    window: { __ModuleLoader__: { load(value) { definition = value } } },
    document: {
      createElement() { return { setAttribute() {}, remove() {}, textContent: '' } },
      head: { appendChild() {} },
    },
  }
  vm.runInNewContext(CLIENT_SOURCE, sandbox, { filename: 'lib/client.js' })
  assert.equal(definition.id, NS)
  return definition.factory(name => {
    assert.equal(name, 'react')
    return React
  })
}

test('client declares its services and registers real per-locale dictionaries', () => {
  const plugin = loadPlugin()
  const harness = createHarness()
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'locale'])
  assert.doesNotThrow(() => plugin.apply(harness.ctx))

  const dictionaries = harness.getRegistration()
  assert.deepEqual(Object.keys(dictionaries).sort(), ['en', 'zh'])
  assert.equal(typeof dictionaries.zh.open, 'string')
  assert.equal(typeof dictionaries.en.open, 'string')

  const settings = harness.slots.find(entry => entry.descriptor.name === 'settings.section')
  const tab = harness.tabs.find(entry => entry.id === NS)
  assert.ok(settings, 'settings section registered')
  assert.ok(tab, 'right-sidebar tab registered')
  assert.equal(settings.descriptor.label(), 'Limt VRAM 守护')
  assert.equal(tab.title(), 'Limt VRAM 守护')
  assert.equal(tab.guide[0].title(), 'Limt VRAM 守护')

  harness.setLocale('en')
  assert.equal(settings.descriptor.label(), 'Limt VRAM Guard')
  assert.equal(tab.title(), 'Limt VRAM Guard')
  assert.equal(tab.guide[0].description(), 'Watch ComfyUI VRAM and RAM. Reclaim memory natively while idle; never interrupt active work.')
})

test('client owns its dictionaries and resets translations when unloaded', () => {
  const plugin = loadPlugin()
  const harness = createHarness()
  plugin.apply(harness.ctx)
  const settings = harness.slots.find(entry => entry.descriptor.name === 'settings.section')
  const dictionaryEffect = harness.effects.find(entry => /locale|dictionaries/.test(entry.label))
  assert.ok(dictionaryEffect, 'locale registration is owned by an effect')
  assert.ok(harness.getRegistration(), 'registry is populated while active')

  dictionaryEffect.dispose()
  assert.equal(harness.getRegistration(), null)
  assert.equal(settings.descriptor.label(), 'Limt VRAM Guard', 'unloaded callbacks use the local fallback without reading a stale registry')
})
