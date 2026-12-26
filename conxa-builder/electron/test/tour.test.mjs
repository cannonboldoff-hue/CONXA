import test from 'node:test'
import assert from 'node:assert'
import { DEMOS, getDemo, isAllowedAnswer, stepsFor, welcomeFor } from '../renderer/src/lib/tourScripts.ts'

test('four demos, each with a full path ending in a finish button', () => {
  assert.strictEqual(DEMOS.length, 4)
  for (const d of DEMOS) {
    const steps = stepsFor(d)
    assert.ok(steps.length > 6)
    assert.deepStrictEqual(steps.at(-1).advance, { button: 'Finish tour' })
    assert.ok(d.startPath.startsWith('/practice/'))
    assert.ok(getDemo(d.id))
  }
})

test('every locked step names a target; only the closing step is free-roam', () => {
  for (const s of stepsFor(DEMOS[0])) {
    if (s.lock) assert.ok(s.target?.length, s.id)
    if (s.id === 'done') assert.strictEqual(s.lock, false)
    // Recording and questions point at their card, so the note never sits under the native browser view.
    if (['record', 'questions'].includes(s.id)) assert.strictEqual(s.lock, true)
  }
})

test('tour text uses no technical words', () => {
  const bad = /selector|step id|\blog\b|stack|config|json|xpath/i
  for (const d of DEMOS) for (const s of stepsFor(d)) assert.ok(!bad.test(s.text), s.text)
})

test('the record step is open only at Finish and save, never the whole recording card', () => {
  for (const d of DEMOS) {
    const rec = stepsFor(d).find((s) => s.id === 'record')
    assert.deepStrictEqual(rec.target, ['finish-recording'])
  }
})

test('each demo names the only answers that can be clicked', () => {
  for (const d of DEMOS) {
    assert.ok(d.answers?.length, d.id)
  }
  assert.strictEqual(isAllowedAnswer(['Yes, that’s the row'], "yes, that's the ROW"), true)
  assert.strictEqual(isAllowedAnswer(['No, just do it'], 'Yes, ask someone first'), false)
})

test('the tour ends with approve and a closing pop-up; there is no Publish page', () => {
  for (const d of DEMOS) {
    const steps = stepsFor(d)
    assert.deepStrictEqual(steps.map((s) => s.id).slice(-4), ['open-test', 'test', 'tested', 'done'])
    assert.ok(!steps.some((s) => /publish|new-group|group-/.test(s.id)))
    assert.ok(/your admin releases approved workflows to your groups/i.test(steps.at(-1).text))
  }
})

test('the tour starts on the real chat start, and no note is a wall of text', () => {
  for (const d of DEMOS) {
    const steps = stepsFor(d)
    assert.deepStrictEqual(steps[0].target, ['nw-send'])
    for (const s of steps) assert.ok(s.text.length <= 170, `${s.id}: ${s.text.length}`)
  }
})

test('who is welcomed: builders, run-only staff, and nobody who has used Conxa before', () => {
  const fresh = { mode: null, introSeen: false, usedBefore: false }
  assert.strictEqual(welcomeFor(['chat', 'builder'], fresh), 'build')
  assert.strictEqual(welcomeFor(['builder'], fresh), 'build')
  assert.strictEqual(welcomeFor(['chat'], fresh), 'run')
  assert.strictEqual(welcomeFor([], fresh), null)
  for (const seen of [{ usedBefore: true }, { introSeen: true }, { mode: 'experienced' }]) {
    assert.strictEqual(welcomeFor(['chat', 'builder'], { ...fresh, ...seen }), null)
  }
})
