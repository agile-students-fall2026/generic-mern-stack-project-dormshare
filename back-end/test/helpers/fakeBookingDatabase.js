// A small in-memory stand-in for the shared database's Booking and BookingLock
// models, so the database code path of routes/bookings.js runs in the normal test
// suite. It supports only what that file uses. Real query and transaction
// behaviour is covered by test-atlas/bookings.test.js.
//
// - Every query waits a tick, so concurrent HTTP requests really interleave.
// - Transactions are modelled the way the routes rely on them: bumping a
//   listing's lock document blocks other transactions that bump the same one
//   until the first transaction ends.
// - beforeNextUpdate(fn) runs fn just before the next booking update matches,
//   which simulates another request getting in between a route's read and write.

const tick = () => new Promise((resolve) => setImmediate(resolve));
const clone = (value) => structuredClone(value);
const valueAt = (object, path) => path.split(".").reduce((value, key) => value?.[key], object) ?? null;

function matches(row, filter) {
  return Object.entries(filter).every(([path, condition]) => {
    if (path === "$or") return condition.some((option) => matches(row, option));
    const value = valueAt(row, path);
    if (condition && typeof condition === "object" && !Array.isArray(condition)) {
      return Object.entries(condition).every(([operator, operand]) => {
        if (operator === "$in") return operand.includes(value);
        if (operator === "$ne") return value !== operand;
        if (operator === "$lt") return value < operand;
        if (operator === "$gt") return value > operand;
        throw new Error(`Unsupported operator ${operator}`);
      });
    }
    return value === (condition ?? null);
  });
}

const asDocument = (row) => row && Object.assign(clone(row), {
  toJSON() { const { toJSON: _unused, ...plain } = this; return plain; },
});

// A thenable that also supports the chained calls the routes use.
function query(run) {
  const promise = tick().then(run);
  return { then: (resolve, reject) => promise.then(resolve, reject), lean: () => promise, sort: () => promise, session: () => promise };
}

export function createFakeDatabase(rows = []) {
  const pending = [];
  const held = new Map(); // listingId -> promise released when its transaction ends
  let lastId = 100;

  const Booking = {
    rows,
    beforeNextUpdate(fn) { pending.push(fn); },
    findOne: (filter) => query(() => asDocument(rows.find((row) => matches(row, filter)) ?? null)),
    find: (filter) => query(() => rows.filter((row) => matches(row, filter)).map(asDocument)),
    exists: (filter) => query(() => (rows.some((row) => matches(row, filter)) ? { _id: "x" } : null)),
    countDocuments: (filter) => query(() => rows.filter((row) => matches(row, filter)).length),
    async create(fields) {
      await tick();
      rows.push(clone(fields));
      return asDocument(fields);
    },
    async findOneAndUpdate(filter, { $set }) {
      await tick();
      const hook = pending.shift();
      if (hook) await hook();
      const row = rows.find((item) => matches(item, filter));
      if (!row) return null;
      Object.assign(row, clone($set));
      return asDocument(row);
    },
  };

  const BookingLock = {
    bumps: 0,
    async updateOne({ _id }, _update, { session }) {
      if (!session?.transaction) throw new Error("Booking locks must be bumped inside a transaction.");
      while (held.has(_id)) await held.get(_id);
      let release;
      held.set(_id, new Promise((resolve) => { release = resolve; }));
      session.transaction.onEnd.push(() => { held.delete(_id); release(); });
      BookingLock.bumps += 1;
    },
  };

  const connection = {
    async startSession() {
      const session = {
        transaction: null,
        async withTransaction(work) {
          session.transaction = { onEnd: [] };
          try {
            return await work();
          } finally {
            for (const end of session.transaction.onEnd) end();
            session.transaction = null;
          }
        },
        async endSession() {},
      };
      return session;
    },
  };

  // Reviews (#216), with the unique { bookingId, reviewerId } index.
  const reviews = [];
  const Review = {
    rows: reviews,
    findOne: (filter) => query(() => asDocument(reviews.find((row) => matches(row, filter)) ?? null)),
    find: (filter) => {
      const found = tick().then(() => reviews.filter((row) => matches(row, filter)).map(asDocument));
      return { then: (resolve, reject) => found.then(resolve, reject),
        sort: (order) => found.then((list) => list.sort((a, b) => (order.id ?? 1) * (a.id - b.id))) };
    },
    async create(fields) {
      await tick();
      if (reviews.some((row) => row.bookingId === fields.bookingId && row.reviewerId === fields.reviewerId)) {
        throw Object.assign(new Error("E11000 duplicate key"), { code: 11000, keyPattern: { bookingId: 1, reviewerId: 1 } });
      }
      reviews.push(clone(fields));
      return asDocument(fields);
    },
  };

  return { connection, models: { Booking, BookingLock, Review }, allocateId: async () => ++lastId };
}
