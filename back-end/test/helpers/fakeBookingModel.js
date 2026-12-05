// A small in-memory stand-in for the Mongoose Booking model, so the database
// code path of routes/bookings.js runs in the normal test suite. It supports only
// what that file uses. Real query behaviour is covered by test-atlas/bookings.test.js.
//
// beforeNextUpdate(fn) runs fn just before the next findOneAndUpdate matches,
// which simulates another request changing the booking in between.

const clone = (value) => structuredClone(value);
const valueAt = (object, path) => path.split(".").reduce((value, key) => value?.[key], object) ?? null;

function matches(row, filter) {
  return Object.entries(filter).every(([path, condition]) => {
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

const asDocument = (row) => row && Object.assign(clone(row), { toJSON() { const { toJSON: _unused, ...plain } = this; return plain; } });
const query = (promise) => ({ then: (resolve, reject) => promise.then(resolve, reject), lean: () => promise, sort: () => promise });

export function createFakeBookingModel(rows = []) {
  let pending = [];
  return {
    rows,
    beforeNextUpdate(fn) { pending.push(fn); },
    findOne: (filter) => query(Promise.resolve(asDocument(rows.find((row) => matches(row, filter)) ?? null))),
    find: (filter) => query(Promise.resolve(rows.filter((row) => matches(row, filter)).map(asDocument))),
    exists: async (filter) => (rows.some((row) => matches(row, filter)) ? { _id: "x" } : null),
    async create(fields) {
      rows.push(clone(fields));
      return asDocument(fields);
    },
    async findOneAndUpdate(filter, { $set }) {
      const hook = pending.shift();
      if (hook) await hook();
      const row = rows.find((item) => matches(item, filter));
      if (!row) return null;
      Object.assign(row, clone($set));
      return asDocument(row);
    },
  };
}
