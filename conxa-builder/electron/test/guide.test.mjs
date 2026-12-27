import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  autoQuestion, clockText, dateProblem, emptyList, emptySchedule, fromCron, listChoices, listQuestion, listReadings,
  newestRequest, openGuide, scheduleQuestion, toCron, whenText,
} from '../renderer/src/lib/guide.ts'

const NOW = new Date(2026, 11, 28, 12, 0)   // Monday 28 December 2026, noon
const flow = (inputs, extra = {}) => ({ workspace_id: 'w', skill: 's', name: 'Raise', description: '', inputs, ...extra })
const INPUTS = [{ name: 'title' }, { name: 'note', optional: true }, { name: 'pin', sensitive: true }]
const ask = (w, a, secrets = {}) => {
  const q = scheduleQuestion(w, { ...emptySchedule(), ...a }, secrets, NOW)
  return q.field ? `${q.ask}:${q.field.name}` : q.ask
}

test('a schedule asks in order, with no inputs, a required one and an optional one', () => {
  assert.equal(ask(undefined, {}), 'workflow')
  assert.equal(ask(flow([], { confirm_goals: ['Pay?'] }), {}), 'blocked')
  assert.equal(ask(flow([]), {}), 'time')
  assert.equal(ask(flow([]), { time: '09:00' }), 'repeat')
  assert.equal(ask(flow([]), { time: '09:00', repeat: 'daily' }), 'confirm')
  assert.equal(ask(flow([]), { time: '09:00', repeat: 'once' }), 'date')
  const done = { time: '09:00', repeat: 'daily' }
  assert.equal(ask(flow(INPUTS), done), 'value:title')
  assert.equal(ask(flow(INPUTS), { ...done, values: { title: 'T' } }), 'value:pin')   // required before optional
  assert.equal(ask(flow(INPUTS), { ...done, values: { title: 'T' } }, { pin: '1' }), 'value:note')
  assert.equal(ask(flow(INPUTS), { ...done, values: { title: 'T' }, skipped: ['note'] }, { pin: '1' }), 'confirm')
})

test('a secret is asked again when it is not in memory, and Change asks only that answer', () => {
  const full = { time: '09:00', repeat: 'daily', values: { title: 'T', note: 'n' } }
  assert.equal(ask(flow(INPUTS), full, { pin: '1' }), 'confirm')
  assert.equal(ask(flow(INPUTS), full), 'value:pin')
  assert.equal(ask(flow(INPUTS), { ...full, time: undefined }, { pin: '1' }), 'time')
  assert.equal(ask(flow(INPUTS), { ...full, values: { note: 'n' } }, { pin: '1' }), 'value:title')
})

test('once today with a passed time asks the day again, and a year ahead is too far', () => {
  assert.equal(ask(flow([]), { time: '09:00', repeat: 'once', date: '2026-12-28' }), 'date')
  assert.equal(dateProblem({ ...emptySchedule(), time: '09:00', repeat: 'once', date: '2026-12-28' }, NOW), 'passed')
  assert.equal(ask(flow([]), { time: '13:00', repeat: 'once', date: '2026-12-28' }), 'confirm')
  assert.equal(dateProblem({ ...emptySchedule(), time: '09:00', repeat: 'once', date: '2027-12-27' }, NOW), '')
  assert.equal(dateProblem({ ...emptySchedule(), time: '09:00', repeat: 'once', date: '2027-12-29' }, NOW), 'far')
})

test('timetables round-trip, and one that is none of the three is kept exactly', () => {
  for (const [cron, repeat] of [['5 9 * * *', 'daily'], ['0 18 * * 1-5', 'weekdays'], ['30 9 29 12 *', 'once']]) {
    const a = { ...emptySchedule(), ...fromCron(cron, 'x', NOW) }
    assert.equal(a.repeat, repeat)
    assert.equal(toCron(a), cron)
  }
  const monday = { ...emptySchedule(), ...fromCron('30 9 * * 1', 'every Monday at 09:30', NOW) }
  assert.deepEqual(monday.asked, { cron: '30 9 * * 1', when: 'every Monday at 09:30' })
  assert.equal(toCron(monday), '30 9 * * 1')
  assert.equal(whenText(monday, NOW), 'Every Monday at 09:30')
  assert.equal(ask(flow([]), monday), 'confirm')
  assert.equal(whenText({ ...emptySchedule(), time: '09:00', repeat: 'once', date: '2026-12-29' }, NOW), 'Once, tomorrow at 9:00 AM')
  assert.equal(whenText({ ...emptySchedule(), time: '09:00', repeat: 'once', date: '2027-01-01' }, NOW), 'Once, on Friday 1 January at 9:00 AM')
})

test('a day asked for in chat that is already behind us means next year', () => {
  assert.equal(fromCron('0 9 5 1 *', 'x', NOW).date, '2027-01-05')
})

test('the clock reads midnight and noon the way people say them', () => {
  assert.equal(clockText('09:00'), '9:00 AM')
  assert.equal(clockText('00:05'), '12:05 AM')
  assert.equal(clockText('12:00'), '12:00 PM')
})

const file = (over = {}) => ({ headers: ['A', 'B'], rows: 1, sample: [], match: {}, how: {}, matched_by: 'names', readings: {}, ...over })
const column = (f, a = {}) => {
  const q = listQuestion(flow(INPUTS), f, { ...emptyList('x.csv'), ...a })
  return q ? `${q.ask}${q.field ? `:${q.field.name}` : ''}` : null
}

test('a list asks about guesses and unmatched columns, not saved optional ones', () => {
  assert.equal(column(undefined), 'file')
  assert.equal(column(file({ match: { title: 'A' }, how: { title: 'similar' } })), 'guess:title')
  assert.equal(column(file({ match: { title: 'A' }, how: { title: 'name' } })), 'column:pin')   // required before optional
  const matched = file({ match: { title: 'A', pin: 'B' }, how: { title: 'name', pin: 'saved' } })
  assert.equal(column(matched), 'column:note')
  assert.equal(column(matched, { picks: { note: '' } }), null)
  assert.equal(column({ ...matched, matched_by: 'saved' }), null)
})

test('readings, choices and the by-itself questions', () => {
  const a = { ...emptyList('x.csv'), readings: { gone: { kind: 'date', order: 'DMY' } }, skip: [3], fixes: { 2: { title: 'T', note: ' ' }, 4: { title: '' } } }
  assert.deepEqual(listReadings(file({ match: { title: 'A' }, readings: { title: { kind: 'date', order: 'MDY' } } }), a), { title: { kind: 'date', order: 'MDY' } })
  assert.deepEqual(listChoices(a), { skip_rows: [3], overrides: { 2: { title: 'T' } } })
  assert.equal(autoQuestion({}), 'how')
  assert.equal(autoQuestion({ how: 'time' }), 'time')
  assert.equal(autoQuestion({ how: 'time', time: '09:00' }), 'days')
  assert.equal(autoQuestion({ how: 'time', time: '09:00', weekdays: false }), 'folder')
  assert.equal(autoQuestion({ how: 'arrival' }), 'folder')
  assert.equal(autoQuestion({ how: 'arrival', folder: 'd' }), 'confirm')
})

const at = (hoursAgo) => new Date(NOW.getTime() - hoursAgo * 3600_000).toISOString()
const card = (state, extra = {}) => ({ id: 'c', kind: 'card', card_type: 'guided_list', card_id: 'k', state, ts: at(1), ...extra })
const runReply = { id: 'r', kind: 'assistant_message', ts: at(2), reply: { tool: 'run' } }

test('the newest request skips a cancelled conversation', () => {
  assert.equal(newestRequest([runReply, card('closed')]).id, 'r')
  assert.equal(newestRequest([runReply, card('done')]).id, 'c')
  assert.equal(newestRequest([card('open'), runReply]).id, 'r')
  assert.equal(newestRequest([{ id: 'u', kind: 'user_message', ts: at(0) }]), undefined)
})

test('only a fresh open conversation waits for an answer', () => {
  const now = NOW.getTime()
  assert.equal(openGuide([card('open')], now).id, 'c')
  assert.equal(openGuide([card('running')], now), undefined)
  assert.equal(openGuide([card('open', { ts: at(13) })], now), undefined)
  assert.equal(openGuide([card('open', { ts: at(13), updated_ts: at(1) })], now).id, 'c')
  assert.equal(openGuide([card('open'), runReply], now), undefined)
})
