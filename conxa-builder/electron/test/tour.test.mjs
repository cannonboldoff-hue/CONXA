import test from 'node:test'
import assert from 'node:assert'
import { DEMOS, getDemo, isAllowedAnswer, stepsFor } from '../renderer/src/lib/tourScripts.ts'

test('four demos, each with a full path ending in a finish button', () => {
  assert.strictEqual(DEMOS.length, 4)
  for (const d of DEMOS) {
    const steps = stepsFor(d)
    assert.ok(steps.length > 8)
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

test('each demo names the only answers that can be clicked, and the hint says them', () => {
  for (const d of DEMOS) {
    assert.ok(d.answers?.length, d.id)
    for (const a of d.answers) assert.ok(d.answerHint.includes(a), `${d.id}: ${a}`)
  }
  assert.strictEqual(isAllowedAnswer(['Yes, that’s the row'], "yes, that's the ROW"), true)
  assert.strictEqual(isAllowedAnswer(['No, just do it'], 'Yes, ask someone first'), false)
})

test('the tour ends with approve, the Publish page (pretend) and a closing pop-up', () => {
  for (const d of DEMOS) {
    const steps = stepsFor(d)
    assert.deepStrictEqual(steps.map((s) => s.id).slice(-6), ['open-test', 'test', 'tested', 'publish', 'publish-fill', 'done'])
    // The sidebar Publish opens the real page (nothing is taken from the click); the page is pretend while touring.
    assert.deepStrictEqual(steps.find((s) => s.id === 'publish').advance, { click: 'nav-publish' })
    const fill = steps.find((s) => s.id === 'publish-fill')
    assert.deepStrictEqual(fill.target, ['practice-version', 'practice-notes', 'practice-publish'])
    assert.ok(/nothing is really published/i.test(fill.text))
    assert.ok(/ask your admin to release the workflows so they reach your users/i.test(steps.at(-1).text))
  }
})
