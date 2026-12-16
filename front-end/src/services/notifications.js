import { api } from './api.js'

const changeListeners = new Set()
export function subscribeNotificationChanges(listener) {
  changeListeners.add(listener)
  return () => changeListeners.delete(listener)
}

const changed = (change) => {
  for (const listener of changeListeners) listener(change)
}

export const getNotifications = () => api('/notifications')
export const getUnreadCount = async () =>
  (await getNotifications()).filter((item) => !item.isRead).length

const setRead = async (id, isRead) => {
  const notification = await api(`/notifications/${encodeURIComponent(id)}`, {
    method: 'PATCH', body: { isRead },
  })
  changed({ notification })
  return notification
}

export const markNotificationRead = (id) => setRead(id, true)
export const markNotificationUnread = (id) => setRead(id, false)
export const markAllNotificationsRead = async () => {
  const notifications = await api('/notifications/read-all', { method: 'POST' })
  changed({ notifications })
  return notifications
}
