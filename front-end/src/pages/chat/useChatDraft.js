import { useCallback, useRef, useSyncExternalStore } from 'react'
import { getMockDataRevision } from '../../services/mockDataService.js'
import { completeChatDraftSend, getChatDraft, getChatDraftGeneration, saveChatDraft, subscribeChatDrafts } from '../../services/chatDrafts.js'

export function useChatDraft(conversationId) {
  const revision = useRef(getMockDataRevision()).current
  const snapshot = useCallback(() => revision === getMockDataRevision() ? getChatDraft(conversationId) : '', [conversationId, revision])
  const draft = useSyncExternalStore(subscribeChatDrafts, snapshot)
  const updateDraft = useCallback((next) => {
    const value = typeof next === 'function' ? next(getChatDraft(conversationId)) : next
    saveChatDraft(conversationId, value, revision)
  }, [conversationId, revision])
  const prepareSend = useCallback(() => {
    const generation = getChatDraftGeneration(conversationId)
    return (text) => completeChatDraftSend(conversationId, text, revision, generation)
  }, [conversationId, revision])
  return [draft, updateDraft, prepareSend]
}
