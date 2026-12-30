import test from 'node:test'
import assert from 'node:assert'
import { settledGroup } from '../renderer/src/lib/newWorkflow.ts'

const sales = { group: { id: 'g1', name: 'Sales' } }
const finance = { group: { id: 'g2', name: 'Finance' } }

test('one group is never asked about', () => {
  assert.strictEqual(settledGroup([sales], null), sales)
})

test('a draft that names a group the person may build in settles it, by id or by name', () => {
  assert.strictEqual(settledGroup([sales, finance], { group_id: 'g2' }), finance)
  assert.strictEqual(settledGroup([sales, finance], { group: 'Finance' }), finance)
})

test('several groups and none named, or one they may not build in: ask', () => {
  assert.strictEqual(settledGroup([sales, finance], null), undefined)
  assert.strictEqual(settledGroup([sales, finance], { name: 'x' }), undefined)
  assert.strictEqual(settledGroup([sales, finance], { group_id: 'gone' }), undefined)
  assert.strictEqual(settledGroup([], null), undefined)
})
