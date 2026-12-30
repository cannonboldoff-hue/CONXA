import test from 'node:test'
import assert from 'node:assert/strict'
import { putBack, selectAttached, setAttached, useAttachStore } from '../renderer/src/store/attachStore.ts'

const box = (id) => selectAttached(id)(useAttachStore.getState())

test('attached files stay with their own chat, and an unused one goes back to the chat it was sent in', () => {
  setAttached('chat:a', ['a.pdf'])
  setAttached('chat:b', ['b.pdf'])
  assert.deepEqual([box('chat:a').files, box('chat:b').files, box('chat:c').files], [['a.pdf'], ['b.pdf'], []])
  // sent from A, another file attached there meanwhile, and the answer arrives while B is open
  setAttached('chat:a', [])
  setAttached('chat:a', ['new.pdf'])
  putBack('chat:a', ['a.pdf', 'new.pdf'])
  assert.deepEqual([box('chat:a').files, box('chat:b').files], [['a.pdf', 'new.pdf'], ['b.pdf']])
  putBack('chat:c', ['C:/bills'], 'C:/bills')
  assert.equal(box('chat:c').folder, 'C:/bills')
})
