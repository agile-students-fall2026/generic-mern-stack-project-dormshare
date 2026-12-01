// Temporary bridge for feature owners still migrating their shared mock store.
// Only public directory records cross this boundary, never private User documents.
export function createAccountDirectory(store, accounts) {
  return {
    async load() {
      const data = await store.load();
      const users = new Map(data.users.map((user) => [user.id, user]));
      for (const user of await accounts.directory()) users.set(user.id, user);
      return { ...data, users: [...users.values()] };
    },
  };
}
