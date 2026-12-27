import test from 'node:test'
import assert from 'node:assert'
import { DEMOS, getDemo, guideSteps, chatScene, inPracticeChat, isAllowedAnswer, sceneAt, nextName, stepsFor, welcomeFor } from '../renderer/src/lib/tourScripts.ts'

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
  for (const id of [...DEMOS.map((d) => d.id), 'chat']) {
    for (const s of guideSteps(id)) assert.ok(!bad.test(`${s.text} ${s.detail ?? ''}`), s.text)
  }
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

test('after approve the tour asks for the workflow in Chat; there is no Publish page', () => {
  for (const d of DEMOS) {
    const steps = stepsFor(d)
    assert.deepStrictEqual(steps.map((s) => s.id).slice(-7), ['test', 'tested', 'to-chat', 'chat-send', 'chat-run', 'chat-watch', 'done'])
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

test('the Chat guide: the person sends and runs, and the practice chat shows only from Chat on', () => {
  const steps = guideSteps('chat')
  assert.deepStrictEqual(steps.map((s) => s.id), ['chat-send', 'chat-run', 'chat-watch', 'done'])
  // Nothing starts by itself: sending and running are both the person's own clicks.
  assert.deepStrictEqual(steps[1].advance, { click: 'chat-run' })
  assert.ok(/nothing really ran/i.test(steps.at(-1).detail))
  for (const s of steps) {
    assert.ok(s.text.length <= 170, `${s.id}: ${s.text.length}`)
    if (s.lock) assert.ok(s.target?.length, s.id)
  }
  assert.strictEqual(inPracticeChat('chat', 0), true)
  const build = guideSteps('billing')
  assert.strictEqual(inPracticeChat('billing', build.findIndex((s) => s.id === 'to-chat')), false)
  assert.strictEqual(inPracticeChat('billing', build.findIndex((s) => s.id === 'chat-send')), true)
  assert.strictEqual(inPracticeChat(null, 0), false)
})

test('who is welcomed: everyone who was never asked, after an update too', () => {
  const fresh = { mode: null, introSeen: false }
  assert.strictEqual(welcomeFor(['chat', 'builder'], fresh), 'build')
  assert.strictEqual(welcomeFor(['builder'], fresh), 'build')
  assert.strictEqual(welcomeFor(['chat'], fresh), 'run')
  assert.strictEqual(welcomeFor([], fresh), null)
  // Having run an older Conxa does not count as having been asked.
  assert.strictEqual(welcomeFor(['chat', 'builder'], { ...fresh, usedBefore: true }), 'build')
  for (const seen of [{ introSeen: true }, { mode: 'experienced' }]) {
    assert.strictEqual(welcomeFor(['chat', 'builder'], { ...fresh, ...seen }), null)
  }
})

test('a taken practice name gets the next number', () => {
  assert.strictEqual(nextName('Report'), 'Report 2')
  assert.strictEqual(nextName('Onboard a new customer 7'), 'Onboard a new customer 8')
})

test('the practice browser types every box, then presses every button, then stops', () => {
  for (const id of [...DEMOS.map((d) => d.id), 'chat']) {
    const scene = chatScene(id)
    assert.deepStrictEqual(sceneAt(scene, 0).typed, scene.fields.map(() => 0), id)
    const end = sceneAt(scene, 1000)
    assert.deepStrictEqual(end.typed, scene.fields.map(([, v]) => v.length), id)
    assert.strictEqual(end.pressed, scene.presses.length, id)
    assert.ok(end.done, id)
    assert.ok(!sceneAt(scene, 5).done, id)
  }
})

test('a failed test never leaves the guide stuck: the step waiting for Approve also watches for the failure', () => {
  assert.strictEqual(stepsFor(DEMOS[0]).find((s) => s.id === 'tested').failed, 'test-failed')
})
