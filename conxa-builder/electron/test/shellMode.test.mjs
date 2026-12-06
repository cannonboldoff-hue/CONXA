import test from 'node:test'
import assert from 'node:assert/strict'
import { modeForPath, allowedModes, listProgress, syncAgo } from '../renderer/src/lib/shellMode.ts'

test('modeForPath', () => {
  for (const p of ['/chat', '/chat/abc', '/my-workflows', '/my-workflows/w/s', '/schedule', '/schedule/new']) {
    assert.equal(modeForPath(p), 'chat', p)
  }
  for (const p of ['/new', '/w/1', '/workflows/1', '/groups/g', '/edit', '/edit/x', '/human-edit', '/app-maps', '/publish']) {
    assert.equal(modeForPath(p), 'builder', p)
  }
  assert.equal(modeForPath('/sign-in/g1/chat'), 'chat')
  assert.equal(modeForPath('/sign-in/g1/builder'), 'builder')
  assert.equal(modeForPath('/welcome'), null)
  assert.equal(modeForPath('/settings'), null)
  assert.equal(modeForPath('/newer'), null)
})

const me = (o) => ({ is_admin: false, roles: { builder: false, runner: false }, groups: {}, ...o })
test('allowedModes', () => {
  assert.deepEqual(allowedModes(undefined), ['chat', 'builder'])
  assert.deepEqual(allowedModes(me({ is_admin: true })), ['chat', 'builder'])
  assert.deepEqual(allowedModes(me({ roles: { builder: true, runner: false } })), ['builder'])
  assert.deepEqual(allowedModes(me({ roles: { builder: false, runner: true } })), ['chat'])
  assert.deepEqual(allowedModes(me({ groups: { g: ['run'] } })), ['chat'])
  assert.deepEqual(allowedModes(me({})), [])
  assert.deepEqual(allowedModes(me({ can_chat: false, can_build: true, is_admin: true })), ['builder'])
})

test('listProgress', () => {
  assert.equal(listProgress(7, 50, 6, 0), 'Row 7 of 50 · 6 done · 0 failed · 44 left')
})

test('syncAgo', () => {
  const now = new Date(2026, 11, 6, 15, 0, 0).getTime()
  assert.equal(syncAgo(now - 30_000, now), 'just now')
  assert.equal(syncAgo(now - 5 * 60_000, now), '5 min ago')
  assert.equal(syncAgo(new Date(2026, 11, 6, 9, 5).getTime(), now), 'at 09:05')
  assert.equal(syncAgo(new Date(2026, 11, 1, 9, 5).getTime(), now), new Date(2026, 11, 1, 9, 5).toLocaleDateString())
})
