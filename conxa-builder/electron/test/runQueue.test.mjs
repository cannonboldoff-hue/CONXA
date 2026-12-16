import test from 'node:test'
import assert from 'node:assert/strict'
import { claimRequest, holdsTurn, nextStep, releaseRequest, requestStarting } from '../renderer/src/lib/runQueue.ts'

const item = (state = 'waiting', over = {}) => ({ state, askFirst: false, pressed: true, ...over })
const line = (items, over = {}) => ({ finished: false, asking: false, items, ...over })

test('a line starts its items in the order given, one at a time', () => {
  assert.deepEqual(nextStep(line([item(), item()]), false), { do: 'start', index: 0 })
  assert.deepEqual(nextStep(line([item('done'), item(), item()]), false), { do: 'start', index: 1 })
  assert.deepEqual(nextStep(line([item('running'), item()]), false), { do: 'idle' })
})

test('when every item is settled the line finishes', () => {
  assert.deepEqual(nextStep(line([item('done'), item('done')]), false), { do: 'finish' })
  assert.deepEqual(nextStep(line([item('done')], { finished: true }), false), { do: 'idle' })
})

test('a failure asks the person and the line starts nothing until they answer', () => {
  assert.deepEqual(nextStep(line([item('done'), item('failed'), item()], { asking: true }), false), { do: 'idle' })
  // after "Try again" the failed one is waiting again, and goes first
  assert.deepEqual(nextStep(line([item('done'), item('waiting'), item()]), false), { do: 'start', index: 1 })
})

test('Stop skips what is left and the line ends', () => {
  assert.deepEqual(nextStep(line([item('done'), item('skipped'), item('skipped')]), false), { do: 'finish' })
})

test('an item that cannot be undone waits for the person press, then goes', () => {
  assert.deepEqual(nextStep(line([item('waiting', { askFirst: true, pressed: false })]), false), { do: 'press' })
  assert.deepEqual(nextStep(line([item('waiting', { askFirst: true, pressed: true })]), false), { do: 'start', index: 0 })
})

test('another run in the way makes the line wait, and it never starts over it', () => {
  assert.deepEqual(nextStep(line([item()]), true), { do: 'wait' })
  // the press comes before the wait: the card shows its button even while another run goes
  assert.deepEqual(nextStep(line([item('waiting', { askFirst: true, pressed: false })]), true), { do: 'press' })
})

test('a run still keeps its turn until its own chat has its result (BUG-54)', () => {
  const run = (over) => ({ status: 'finished', chat: { itemId: 'a' }, result: { ok: true }, ...over })
  assert.equal(holdsTurn(null), false)
  assert.equal(holdsTurn({ status: 'running' }), true)
  assert.equal(holdsTurn(run({ result: { ok: false, ask: {} } })), true)
  assert.equal(holdsTurn(run({})), true) // worked: its note and browser are not yet put away
  assert.equal(holdsTurn(run({ chat: undefined })), false) // no chat waits for it
  assert.equal(holdsTurn(run({ result: { ok: false } })), false) // failed or stopped: the next may start (BUG-29)
})

test('one chat request is started once: a second claim is refused until the first is released (EZ-58)', () => {
  assert.equal(claimRequest('r1'), true)
  assert.equal(requestStarting('r1'), true)
  assert.equal(claimRequest('r1'), false)
  assert.equal(claimRequest('r2'), true)
  releaseRequest('r1'); releaseRequest('r2')
  assert.equal(requestStarting('r1'), false)
})
