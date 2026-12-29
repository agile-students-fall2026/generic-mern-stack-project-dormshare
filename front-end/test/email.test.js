import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validEmail } from '../src/context/email.js'

test('account forms accept valid email addresses from any domain', () => {
  for (const email of ['student@nyu.edu', 'member@example.com', 'member+share@community.co.uk']) assert.equal(validEmail(email), true, email)
  for (const email of ['', 'missing-domain@', 'member@localhost', 'two@@example.com', 'member name@example.com', null, `x${'a'.repeat(250)}@example.com`]) assert.equal(validEmail(email), false, String(email))
})
