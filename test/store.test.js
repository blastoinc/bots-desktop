const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { tmpdir } = require('node:os')
const { createStore, migrate, startup } = require('../src/main/store')

test('versioned migration, bounds, normalization and reset', t => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'bots-'))
  t.after(() => fs.rmSync(dir, { recursive: true }))
  const file = path.join(dir, 'settings.json')
  const windowBounds = { width: 800, height: 600, x: -1, y: 50 }
  fs.writeFileSync(file, JSON.stringify({ version: 1, serverUrl: 'https://Example.org/', windowBounds }))
  const store = createStore(file)
  assert.equal(store.read().configured, true)
  assert.equal(store.read().workspaceUrl, 'https://example.org')
  assert.deepEqual(store.read().bounds, windowBounds)
  store.save({ theme: 'dark', language: 'es', recentWorkspaces: ['bad', 'https://a', 'https://a/'] })
  assert.deepEqual(createStore(file).read(), store.read())
  assert.deepEqual(store.read().recentWorkspaces, ['https://a'])
  store.reset()
  assert.deepEqual(store.read(), migrate({}))
  assert.equal(store.read().configured, false)
  assert.throws(() => migrate({ version: 99 }))
  fs.writeFileSync(file, '{')
  assert.equal(createStore(file).read().version, 2)
  assert.equal(migrate({ bounds: {}, theme: 'unknown' }).theme, 'system')
})

test('three consecutive rapid unclean launches enter recovery, clean or stable launch clears count', () => {
  let state = startup(migrate({}), 0)
  for (let i = 1; i <= 3; i++) {
    state = startup(state, i * 2000)
    assert.equal(state.safe, i === 3)
  }
  assert.equal(startup(state, 36000).crashes, 0)
  assert.equal(startup({ ...state, started: null }, 7000).safe, false)
})
