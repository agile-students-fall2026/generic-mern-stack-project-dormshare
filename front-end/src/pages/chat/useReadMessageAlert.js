import { useContext, useEffect } from 'react'
import { AuthContext } from '../../context/AuthContext.js'
import { markNotificationRead } from '../../services/notifications.js'
import { conversationAlertId } from '../../services/unreadActivity.js'
import { startAutoRefresh } from './conversationState.js'

export function useReadMessageAlert(conversation) {
  const { currentUser } = useContext(AuthContext)
  const alertId = conversationAlertId(conversation, currentUser?.id)

  useEffect(() => {
    if (!alertId) return
    let acknowledged = false
    const refresh = startAutoRefresh(async () => {
      if (acknowledged) return
      try {
        await markNotificationRead(alertId)
        acknowledged = true
      } catch (error) {
        // An obsolete alert is no longer generated. Do not substitute the ID of
        // the newer, unseen reply. The next loaded conversation handles that.
        if (error.status === 404) acknowledged = true
      }
    }, { interval: 15000, isVisible: () => document.visibilityState !== 'hidden' })
    const readVisible = () => { void refresh.tick() }
    readVisible()
    window.addEventListener('focus', readVisible)
    document.addEventListener('visibilitychange', readVisible)
    return () => {
      refresh.stop()
      window.removeEventListener('focus', readVisible)
      document.removeEventListener('visibilitychange', readVisible)
    }
  }, [alertId])
}
