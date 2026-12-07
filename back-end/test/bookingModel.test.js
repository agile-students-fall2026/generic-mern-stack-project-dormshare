import assert from "node:assert/strict";
import mongoose from "mongoose";
import { describe, it } from "mocha";
import { createModels } from "../models/index.js";

const booking = () => ({
  id: 7, listingId: 1, ownerId: "owner-1", borrowerId: "student-2",
  startDate: "2031-01-01", endDate: "2031-01-04", status: "requested",
  terms: { pricePerDay: 5, rentalTerms: "Return clean.", message: "Hi" },
  totalPrice: 15, createdAt: "2030-12-20", extensionRequest: null,
});

async function withModel(test) {
  const connection = mongoose.createConnection();
  try {
    await test(createModels(connection).Booking);
  } finally { await connection.close(); }
}

describe("Booking model (#207)", () => {
  it("is registered on the shared connection with the contract's indexes", () => withModel(async (Booking) => {
    assert.ok(Booking, "Booking must be registered");
    assert.equal(Booking.collection.collectionName, "bookings");
    const indexes = Booking.schema.indexes();
    const has = (keys, unique) => indexes.some(([fields, options]) =>
      JSON.stringify(fields) === JSON.stringify(keys) && Boolean(options.unique) === unique);
    assert.ok(has({ id: 1 }, true));
    assert.ok(has({ ownerId: 1, status: 1 }, false));
    assert.ok(has({ borrowerId: 1, status: 1 }, false));
    assert.ok(has({ listingId: 1, status: 1 }, false));
    assert.ok(indexes.some(([fields, options]) => fields.sourceOfferId === 1 && options.unique &&
      options.partialFilterExpression?.sourceOfferId?.$type === "number"));
  }));

  it("accepts a booking and serializes only public fields", () => withModel(async (Booking) => {
    const document = new Booking({ ...booking(), sourceOfferId: 3 });
    await document.validate();
    const json = document.toJSON();
    assert.equal(json.id, 7);
    assert.equal(json.listingId, 1);
    assert.equal(json.createdAt, "2030-12-20");
    assert.deepEqual(json.terms, { pricePerDay: 5, rentalTerms: "Return clean.", message: "Hi" });
    for (const key of ["_id", "__v", "updatedAt", "sourceOfferId"]) assert.equal(Object.hasOwn(json, key), false);
    assert.equal(Object.hasOwn(json, "pickupCheck"), false);
  }));

  it("rejects invalid IDs, dates, statuses and amounts", () => withModel(async (Booking) => {
    for (const changes of [
      { id: 0 }, { id: 1.5 }, { listingId: "abc" }, { ownerId: undefined }, { borrowerId: "owner-1" },
      { startDate: "2031-02-30" }, { endDate: "2031-01-01" }, { endDate: "2030-12-31" },
      { status: "lost" }, { totalPrice: -1 }, { terms: { pricePerDay: -5 } }, { terms: undefined },
      { createdAt: "yesterday" }, { extensionRequest: { newEndDate: "2031-01-09", status: "maybe" } },
      { extensionSequence: -1 },
    ]) {
      await assert.rejects(new Booking({ ...booking(), ...changes }).validate(), mongoose.Error.ValidationError,
        JSON.stringify(changes));
    }
  }));

  it("keeps identity fields immutable", () => withModel(async (Booking) => {
    const document = new Booking(booking());
    document.isNew = false;
    for (const [key, value] of [["id", 8], ["listingId", 2], ["ownerId", "x"], ["borrowerId", "y"], ["createdAt", "2031-01-01"]]) {
      document.set(key, value);
      assert.notEqual(document.get(key), value, key);
    }
  }));
});

describe("BookingLock model (#208)", () => {
  it("is registered with numeric listing IDs and never needs a placeholder", async () => {
    const connection = mongoose.createConnection();
    try {
      const { BookingLock } = createModels(connection);
      assert.equal(BookingLock.collection.collectionName, "bookingLocks");
      await new BookingLock({ _id: 3 }).validate();
      assert.equal(new BookingLock({ _id: 3 }).version, 0);
      for (const _id of [0, 1.5, "abc"]) await assert.rejects(new BookingLock({ _id }).validate(), mongoose.Error.ValidationError);
    } finally { await connection.close(); }
  });
});

describe("Booking pickup and return records (#209)", () => {
  const check = (confirmedBy, changes = {}) => ({
    condition: "As described", accessoriesComplete: true, notes: "", confirmedBy,
    confirmedAt: "2031-01-01T10:00:00.000Z", ...changes,
  });
  const handedOver = (changes = {}) => ({
    ...booking(), status: "completed",
    pickupCheck: check("student-2"), returnCheck: check("owner-1"), ...changes,
  });

  it("stores valid checks and returns them", () => withModel(async (Booking) => {
    const document = new Booking(handedOver());
    await document.validate();
    assert.deepEqual(document.toJSON().pickupCheck, check("student-2"));
    assert.deepEqual(document.toJSON().returnCheck, check("owner-1"));
  }));

  it("rejects bad conditions, long notes, bad times and the wrong person", () => withModel(async (Booking) => {
    for (const changes of [
      { pickupCheck: check("student-2", { condition: "Fine" }) },
      { pickupCheck: check("student-2", { accessoriesComplete: "maybe" }) },
      { pickupCheck: check("student-2", { notes: "x".repeat(1001) }) },
      { pickupCheck: check("student-2", { confirmedAt: "yesterday" }) },
      { pickupCheck: check("owner-1") },
      { returnCheck: check("student-2") },
      { pickupCheck: undefined },
    ]) {
      await assert.rejects(new Booking(handedOver(changes)).validate(), mongoose.Error.ValidationError,
        JSON.stringify(changes));
    }
  }));
});
