import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

// The real stores, with only the backend faked: a start nobody pressed says so, and its refusal goes back to the person.
const calls = []
let going = false   // a pressed run that has not ended yet
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
globalThis.window = Object.assign(globalThis, {
  conxa: {
    cmd: async (cmd, payload) => {
      if (cmd === 'my_workflow_run') {
        calls.push(payload)
        if (payload.auto) return { ok: false, code: 'needs_press', message: 'Press Run now yourself.' }
        if (going) return new Promise(() => {})
        return { ok: true, result: { ok: true, message: 'Done.' } }
      }
      return { ok: true, result: { items: [] } }
    },
  },
})
const vite = await createServer({
  configFile: false, logLevel: 'silent', appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  resolve: { alias: { '@': fileURLToPath(new URL('../renderer/src', import.meta.url)) } },
})
after(() => vite.close())
const { useRunStore } = await vite.ssrLoadModule('/renderer/src/store/runStore.ts')
const { useRunQueue } = await vite.ssrLoadModule('/renderer/src/store/runQueue.ts')
const pay = { workspace_id: 'w', skill: 's', name: 'Pay', inputs: [] }
const settle = () => new Promise((done) => setTimeout(done, 50))

test('a refused automatic start leaves no failed run: the card is free for the person press', async () => {
  let told = ''
  await useRunStore.getState().start(pay, {}, { itemId: 'card', onSuccess: () => {}, onNeedsPress: (m) => { told = m } })
  assert.equal(calls.at(-1).auto, true)
  assert.equal(told, 'Press Run now yourself.')
  assert.equal(useRunStore.getState().active, null)
})

test('a press is never sent as an automatic start', async () => {
  await useRunStore.getState().start(pay, {}, { itemId: 'card', onSuccess: () => {} })
  assert.ok(!calls.at(-1).auto)
  useRunStore.getState().clear()
})

test('a line that starts by itself waits for a press when the version there now cannot be undone', async () => {
  const before = calls.length
  useRunQueue.getState().begin('line', 'chat', [{ workflow: pay, inputs: {}, askFirst: false }])
  await settle()
  const item = () => useRunQueue.getState().queues.line.items[0]
  assert.deepEqual([calls.length - before, item().state, item().askFirst, item().pressed], [1, 'waiting', true, false])
  going = true
  useRunQueue.getState().press('line', 0)
  await settle()
  assert.equal(calls.length - before, 2)
  assert.ok(!calls.at(-1).auto)
})
