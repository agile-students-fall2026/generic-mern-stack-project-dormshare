// Quick Borrow storage (#213). With the shared database's QuickBorrowRequest
// model, requests live in MongoDB; otherwise (fixture tests) they use the shared
// mock data store. Routes and the requests board use the same small interface.
export async function quickBorrowStore({ database, mockDataStore }) {
  const Model = database?.models?.QuickBorrowRequest;
  if (Model) {
    return {
      persistent: true,
      async list() {
        const requests = await Model.find().sort({ createdAt: -1, id: -1 });
        return requests.map((item) => item.toJSON());
      },
      async create(fields) {
        const request = await Model.create({ id: await database.allocateId("quickBorrowRequest"), ...fields });
        return request.toJSON();
      },
    };
  }
  const data = await mockDataStore.load();
  return {
    persistent: false,
    async list() { return [...data.quickBorrowRequests]; },
    async create(fields) {
      const request = { id: Math.max(0, ...data.quickBorrowRequests.map((item) => item.id)) + 1, ...fields };
      data.quickBorrowRequests.push(request);
      return request;
    },
  };
}
