import { CURRENT_USER_ID, getMockDataRevision, subscribeMockDataIdentity } from './mockDataService.js'

// Text stays in memory for this page only. Never write private drafts to storage.
const drafts = new Map()
const listeners = new Set()
const maxDrafts = 50
let generation = 0
const notify = () => { for (const listener of listeners) listener() }
subscribeMockDataIdentity(() => { drafts.clear(); notify() })

export function subscribeChatDrafts(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getChatDraft(conversationId) {
  return CURRENT_USER_ID ? drafts.get(String(conversationId))?.text ?? '' : ''
}

export const getChatDraftGeneration = (conversationId) => drafts.get(String(conversationId))?.generation

export function saveChatDraft(conversationId, text, identityRevision) {
  // Late work from a previous account must not recreate a discarded draft.
  if (!CURRENT_USER_ID || identityRevision !== getMockDataRevision()) return
  const key = String(conversationId)
  const value = typeof text === 'string' ? text.slice(0, 1000) : ''
  drafts.delete(key)
  if (value) {
    drafts.set(key, { text: value, generation: ++generation })
    if (drafts.size > maxDrafts) drafts.delete(drafts.keys().next().value)
  }
  notify()
}

export function completeChatDraftSend(conversationId, sentText, identityRevision, sentGeneration) {
  if (getChatDraftGeneration(conversationId) === sentGeneration && getChatDraft(conversationId) === sentText) saveChatDraft(conversationId, '', identityRevision)
}
