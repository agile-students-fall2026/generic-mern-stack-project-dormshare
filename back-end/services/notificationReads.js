// Notification read state (#217). Notifications are derived from bookings, reviews
// and messages; only each user's read markers are stored. With the shared database's
// NotificationRead model they live in MongoDB; otherwise (fixture tests) they stay
// in a per-user Set kept in memory by the router. Both versions expose the same
// interface so the routes don't care where markers live.

// memory: Map of userId -> Set of notification IDs, used only without the database.
export function notificationReadStore(app, memory = new Map()) {
  const { NotificationRead } = app.locals.database?.models ?? {};

  if (NotificationRead) {
    return {
      persistent: true,
      async readIds(userId) {
        const rows = await NotificationRead.find({ userId }).select("notificationId").lean();
        return new Set(rows.map((row) => row.notificationId));
      },
      // The unique { userId, notificationId } index settles two marks at the same
      // moment: the loser's duplicate-key error just means it is already read.
      async markRead(userId, notificationIds) {
        await Promise.all([...new Set(notificationIds)].map(async (notificationId) => {
          try {
            await NotificationRead.create({ userId, notificationId });
          } catch (error) {
            if (error.code !== 11000) throw error;
          }
        }));
      },
      async markUnread(userId, notificationId) {
        await NotificationRead.deleteOne({ userId, notificationId });
      },
    };
  }

  const idsFor = (userId) => {
    if (!memory.has(userId)) memory.set(userId, new Set());
    return memory.get(userId);
  };
  return {
    persistent: false,
    async readIds(userId) { return new Set(idsFor(userId)); },
    async markRead(userId, notificationIds) {
      const ids = idsFor(userId);
      for (const id of notificationIds) ids.add(id);
    },
    async markUnread(userId, notificationId) { idsFor(userId).delete(notificationId); },
  };
}
