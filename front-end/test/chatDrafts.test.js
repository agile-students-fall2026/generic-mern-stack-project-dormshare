import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { completeChatDraftSend, getChatDraft, getChatDraftGeneration, saveChatDraft, subscribeChatDrafts } from '../src/services/chatDrafts.js'
import { getMockDataRevision, setCurrentUserId } from '../src/services/mockDataService.js'
import { draftAfterSend } from '../src/pages/chat/conversationState.js'

afterEach(() => setCurrentUserId(null))

test('unsent text stays with its conversation until cleared', () => {
  setCurrentUserId('draft-owner')
  const revision = getMockDataRevision()
  saveChatDraft(1, 'Pickup by the library', revision)
  saveChatDraft(2, 'Return on Sunday', revision)
  assert.equal(getChatDraft('1'), 'Pickup by the library')
  assert.equal(getChatDraft(2), 'Return on Sunday')
  saveChatDraft(1, '', revision)
  assert.equal(getChatDraft(1), '')
  assert.equal(getChatDraft(2), 'Return on Sunday')
})

test('account changes and sign-out erase drafts and reject late updates', () => {
  setCurrentUserId('draft-owner')
  const oldRevision = getMockDataRevision()
  saveChatDraft(1, 'Private first account draft', oldRevision)
  setCurrentUserId('another-account')
  assert.equal(getChatDraft(1), '')
  saveChatDraft(1, 'Late first account text', oldRevision)
  assert.equal(getChatDraft(1), '')
  saveChatDraft(1, 'Second account draft', getMockDataRevision())
  setCurrentUserId(null)
  assert.equal(getChatDraft(1), '')
  setCurrentUserId('draft-owner')
  assert.equal(getChatDraft(1), '')
})

test('sending clears only the sent text and keeps newer typing', () => {
  setCurrentUserId('draft-owner')
  const revision = getMockDataRevision()
  saveChatDraft(1, 'A second message', revision)
  saveChatDraft(1, draftAfterSend(getChatDraft(1), 'First message'), revision)
  assert.equal(getChatDraft(1), 'A second message')
  saveChatDraft(1, draftAfterSend(getChatDraft(1), 'A second message'), revision)
  assert.equal(getChatDraft(1), '')
})

test('draft memory is bounded by text length and recent conversations', () => {
  setCurrentUserId('draft-owner')
  const revision = getMockDataRevision()
  saveChatDraft(1, 'x'.repeat(2000), revision)
  assert.equal(getChatDraft(1).length, 1000)
  for (let id = 2; id <= 51; id++) saveChatDraft(id, `Draft ${id}`, revision)
  assert.equal(getChatDraft(1), '')
  assert.equal(getChatDraft(51), 'Draft 51')
})

test('send completion updates a reopened conversation without clearing newer typing', () => {
  setCurrentUserId('draft-owner')
  const revision = getMockDataRevision()
  let updates = 0
  const unsubscribe = subscribeChatDrafts(() => { updates += 1 })
  saveChatDraft(1, 'Sending before navigation', revision)
  const sentGeneration = getChatDraftGeneration(1)
  completeChatDraftSend(1, 'Sending before navigation', revision, sentGeneration)
  assert.equal(getChatDraft(1), '')
  saveChatDraft(1, 'New typing after navigation', revision)
  completeChatDraftSend(1, 'The older message', revision, sentGeneration)
  assert.equal(getChatDraft(1), 'New typing after navigation')
  assert.equal(updates, 3)
  unsubscribe()
})

test('newer typing is kept even when it returns to the same text', () => {
  setCurrentUserId('draft-owner')
  const revision = getMockDataRevision()
  saveChatDraft(1, 'Thanks', revision)
  const sentGeneration = getChatDraftGeneration(1)
  saveChatDraft(1, 'Okay', revision)
  saveChatDraft(1, 'Thanks', revision)
  completeChatDraftSend(1, 'Thanks', revision, sentGeneration)
  assert.equal(getChatDraft(1), 'Thanks')
})
