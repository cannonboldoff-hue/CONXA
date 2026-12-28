import test from 'node:test'
import assert from 'node:assert/strict'
import { keepKnown } from '../renderer/src/lib/applications.ts'

const row = (apps, group_id = 'g') => ({ group: 'Loan team', group_id, workspace_id: 'w', skill: 's', apps })
const app = (id, state = 'unknown', checked_at) => ({ id, name: id, state, ...(checked_at ? { checked_at } : {}) })
const data = (...groups) => ({ groups, checked_at: null })

test('a workflow that arrives after an empty list brings its apps', () => {
  assert.deepEqual(keepKnown(data(row([app('salesforce')])), data()).groups[0].apps, [app('salesforce')])
  assert.deepEqual(keepKnown(data(row([app('salesforce')])), undefined).groups[0].apps, [app('salesforce')])
})

test('a reload keeps a sign-in and its time that the engine list does not know', () => {
  const old = data(row([app('salesforce', 'signed_in', 99)]))
  assert.deepEqual(keepKnown(data(row([app('salesforce', 'missing'), app('google')])), old).groups[0].apps,
    [app('salesforce', 'signed_in', 99), app('google')])
})

test('an app the admin removed goes, and the same app in another group is not mixed up', () => {
  const old = data(row([app('a', 'signed_in', 1), app('b', 'signed_in', 1)]))
  assert.deepEqual(keepKnown(data(row([app('a')])), old).groups[0].apps, [app('a', 'signed_in', 1)])
  assert.deepEqual(keepKnown(data(row([app('a')], 'other')), old).groups[0].apps, [app('a')])
})
