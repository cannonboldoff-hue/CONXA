import test from 'node:test'
import assert from 'node:assert/strict'
import { browserOnPage, keepsNav } from '../renderer/src/store/browserStore.ts'

const run = { runId: 'r', tabs: [{ id: 't', active: true }], finished: false, kind: 'test', downloads: [] }

test('the browser shows only on the page it belongs to, and again when the person returns', () => {
  const s = { run, flow: null, folded: false, owner: '/my-applications' }
  assert.equal(browserOnPage(s, '/my-applications'), true)
  assert.equal(browserOnPage(s, '/my-workflows'), false)
  assert.equal(browserOnPage(s, '/my-applications'), true)
})

test('a folded browser stays folded on its own page; a browser with no owner shows everywhere', () => {
  assert.equal(browserOnPage({ run, flow: null, folded: true, owner: '/chat/1' }, '/chat/1'), false)
  assert.equal(browserOnPage({ run, flow: null, folded: false, owner: null }, '/anywhere'), true)
})

test('the pages where installed workflows run keep the sidebar open; building does not', () => {
  assert.equal(keepsNav('/my-applications'), true)
  assert.equal(keepsNav('/chat/1'), true)
  assert.equal(keepsNav('/chat'), true)
  assert.equal(keepsNav('/my-workflows/wrk/skill'), true)
  assert.equal(keepsNav('/w/123'), false)
  assert.equal(keepsNav('/chatter'), false)
  assert.equal(keepsNav(null), false)
})
