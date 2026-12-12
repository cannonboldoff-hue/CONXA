import test from 'node:test'
import assert from 'node:assert/strict'
import { upsertLine, settleLines, runSummary, outputCsv, plainValue, isStructuralLine, outputLines, repeatsLabel } from '../renderer/src/lib/runLog.ts'

test('a later event for the same step replaces it in place', () => {
  let l = upsertLine([], 0, 1, 'Opening the page', 'running')
  l = upsertLine(l, 0, 2, 'Clicking a button', 'running')
  l = upsertLine(l, 0, 1, 'Opening the page', 'done')
  assert.deepEqual(l.map((x) => x.state), ['done', 'running'])
  assert.equal(l.length, 2)
})

test('an answered question starts a new segment instead of overwriting', () => {
  let l = upsertLine([], 0, 1, 'a', 'needs_you')
  l = upsertLine(l, 1, 1, 'a', 'running')
  assert.equal(l.length, 2)
})

test('ending a run settles steps still running', () => {
  const l = settleLines(upsertLine(upsertLine([], 0, 1, 'a', 'done'), 0, 2, 'b', 'running'), 'failed')
  assert.deepEqual(l.map((x) => x.state), ['done', 'failed'])
})

test('the summary names the workflow, its files and its warnings', () => {
  assert.equal(runSummary('Raise issue', [], []), 'Raise issue finished.')
  assert.equal(runSummary('A', ['x.pdf'], ['w']), 'A finished.\nSaved file: x.pdf\nNote: w')
})

test('what a run read is kept in the chat note: a value as a line, a table as short rows', () => {
  assert.equal(runSummary('A', [], [], [{ name: 'extended_forecast_for', value: 'Mon 54F' }]), 'A finished.\nExtended forecast for: Mon 54F')
  const rows = [{ Day: 'Mon', High: '54' }, { Day: 'Tue', High: '51' }]
  assert.equal(runSummary('A', [], [], [{ name: 'forecast', value: rows }]), 'A finished.\nForecast (2 rows):\n  - Mon | 54\n  - Tue | 51')
})

test('an object result reads as words, never raw braces', () => {
  assert.equal(plainValue({ confirmed: true }), 'Confirmed true')
  assert.equal(runSummary('A', [], [], [{ name: 'x', value: { a: 'one', b: 2 } }]), 'A finished.\nX: A one, B 2')
})

test('a table becomes spreadsheet text, quoting cells that hold commas or quotes', () => {
  assert.equal(outputCsv([{ Name: 'a, b', Stars: '9' }, { Name: 'say "hi"', Stars: '' }]), 'Name,Stars\r\n"a, b",9\r\n"say ""hi""",')
})

test('isStructuralLine hides tab and popup placeholders unless they fail', () => {
  assert.equal(isStructuralLine('The click opens a new tab', 'done'), true)
  assert.equal(isStructuralLine('Popup', 'running'), true)
  assert.equal(isStructuralLine('Popup', 'failed'), false)
  assert.equal(isStructuralLine('Click Save', 'done'), false)
})

test('outputLines shows a value that equals its own name once', () => {
  assert.deepEqual(outputLines([{ name: 'displays_an_ad_on_page_load', value: 'Displays an ad on page load' }]), ['Displays an ad on page load'])
})

test('a result that only says its own name again reads once, whatever its full stop or capitals (UX-26, UX-51)', () => {
  assert.equal(repeatsLabel('Your response has been recorded.', 'your_response_has_been_recorded'), true)
  assert.equal(repeatsLabel('Displays an ad on page load', 'displays_an_ad_on_page_load'), true)
  assert.equal(repeatsLabel('Hello World!', 'hello_world'), true)
  assert.equal(repeatsLabel('Getting started with GitHub Team', 'heading'), false)
  assert.deepEqual(outputLines([{ name: 'your_response_has_been_recorded', value: 'Your response has been recorded.' }]), ['Your response has been recorded.'])
})
