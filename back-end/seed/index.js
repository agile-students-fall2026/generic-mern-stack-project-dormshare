import { initializeCounters, reserveIds } from "../database/allocateId.js";
import { prepareFixtures, SeedError, seedDefinitions } from "./prepare.js";

const identity = (definition, record) => Object.fromEntries(definition.key.map((key) => [key, record[key]]));
const storedRelationshipFields = {
  Booking: ["status", "sourceOfferId", "startDate", "endDate", "totalPrice"],
  Message: ["status", "bookingId", "startDate", "endDate", "totalPrice"],
};

export function assertSeedModels(database, fixtures) {
  const required = seedDefinitions.filter((definition) => fixtures[definition.source].length);
  const missing = required.filter((definition) => !database.models[definition.model]).map((definition) => definition.model);
  if (missing.length) throw new SeedError(`Feature models are not registered yet: ${missing.join(", ")}. Add the real schemas before applying seeds.`);
  const models = [database.models.Counter, ...required.map((definition) => database.models[definition.model])];
  if (models.some((model) => !model || model.db !== database.connection)) {
    throw new SeedError("Seed models must use the shared database connection.");
  }
  for (const definition of required) {
    const indexes = database.models[definition.model].schema.indexes();
    const indexed = indexes.some(([keys, options]) => options.unique === true && !options.partialFilterExpression && !options.sparse &&
      Object.keys(keys).length === definition.key.length && definition.key.every((key) => keys[key] === 1));
    if (!indexed) throw new SeedError(`The ${definition.model} model needs its unique seed identity index before applying seeds.`);
  }
  return required;
}

export async function seedDatabase({ database, fixtures }) {
  const prepared = prepareFixtures(fixtures);
  const definitions = assertSeedModels(database, prepared);
  const batches = [];
  // Strict construction and full model validation happen for every record before
  // seed counter reservations/inserts. This catches feature-schema/fixture drift.
  for (const definition of definitions) {
    const Model = database.models[definition.model];
    const records = [];
    for (const record of prepared[definition.source]) {
      try {
        const document = new Model(record, undefined, { strict: "throw" });
        await document.validate();
        const value = document.toObject({ transform: false, virtuals: false, getters: false, depopulate: true, versionKey: false });
        if (definition.key.some((key) => value[key] !== record[key]) ||
            definition.bindings.some((key) => value[key] !== record[key])) throw new Error("Schema changed seed identity.");
        records.push(value);
      } catch {
        throw new SeedError(`Fixtures do not match the ${definition.model} schema. Coordinate with its feature owner.`);
      }
    }
    batches.push({ definition, Model, records });
  }

  await Promise.all([database.models.Counter, ...batches.map(({ Model }) => Model)].map((Model) => Model.init()));
  // Use actual model collections so isolated tests never scan shared collections.
  // Empty, not-yet-registered feature collections can still be read on the same
  // connection when initializing their (otherwise unused) counter.
  await initializeCounters({ collection: (name) => {
    const definition = seedDefinitions.find((definition) => definition.collection === name);
    return database.models[definition.model]?.collection ?? database.connection.collection(name);
  } }, database.models.Counter);
  for (const { definition, records } of batches) if (definition.sequence) {
    const high = Math.max(...records.map((record) => definition.sequence === "report" ? Number(record.id.slice(3)) : record.id));
    await reserveIds(database.models.Counter, definition.sequence, high);
  }

  const apply = async (session) => {
    const existing = new Map();
    for (const { definition, Model, records } of batches) {
      const found = new Map();
      for (const record of records) {
        const selected = [...definition.key, ...definition.bindings, ...(storedRelationshipFields[definition.model] ?? [])];
        const current = await Model.collection.findOne(identity(definition, record), {
          session, projection: Object.fromEntries(selected.map((key) => [key, 1])),
        });
        if (current && definition.bindings.some((key) => current[key] !== record[key])) {
          throw new SeedError(`Existing ${definition.model} identities have different relationships. No seed records were committed.`);
        }
        found.set(JSON.stringify(identity(definition, record)), current);
      }
      existing.set(definition.model, found);
    }
    const currentById = (model, id) => existing.get(model)?.get(JSON.stringify({ id }));
    const incomingMessages = new Map((batches.find(({ definition }) => definition.model === "Message")?.records ?? [])
      .map((message) => [message.id, message]));
    const incomingBookings = new Map((batches.find(({ definition }) => definition.model === "Booking")?.records ?? [])
      .map((booking) => [booking.id, booking]));
    // $setOnInsert preserves each existing side. Validate the relationship that
    // will actually be stored, rather than trusting only the incoming pair.
    for (const incomingBooking of prepared.rentals) if (incomingBooking.sourceOfferId !== undefined) {
      const storedBooking = currentById("Booking", incomingBooking.id);
      const storedOffer = currentById("Message", incomingBooking.sourceOfferId);
      // An existing complete pair can have progressed through extensions or
      // cancellation; this seed adds neither side and must preserve that activity.
      if (storedBooking && storedOffer) continue;
      const booking = storedBooking ?? incomingBookings.get(incomingBooking.id);
      const offer = storedOffer ?? incomingMessages.get(incomingBooking.sourceOfferId);
      if (offer.type !== "offer" || offer.status !== "accepted" || offer.bookingId !== booking.id ||
          booking.sourceOfferId !== offer.id || booking.startDate !== offer.startDate ||
          booking.endDate !== offer.endDate || booking.totalPrice !== offer.totalPrice) {
        throw new SeedError("Existing offer/booking relationship conflicts with demo fixtures. No seed records were committed.");
      }
    }
    // Do not add a completed-rental review if the actual stored booking has moved
    // to a different state; the fixture's stale status cannot authorize a write.
    for (const review of prepared.reviews) {
      const currentReview = existing.get("Review").get(JSON.stringify({ id: review.id }));
      const currentBooking = existing.get("Booking").get(JSON.stringify({ id: review.bookingId }));
      if (!currentReview && currentBooking && currentBooking.status !== "completed") {
        throw new SeedError("Existing booking state does not allow a new demo review. No seed records were committed.");
      }
    }
    const counts = {};
    for (const { definition, Model, records } of batches) {
      counts[definition.collection] = { inserted: 0, existing: 0 };
      for (const record of records) {
        // Already validated through Mongoose above. Native collection access is
        // deliberate: query/timestamp hooks must not add $set/$inc on reruns.
        const result = await Model.collection.updateOne(identity(definition, record), { $setOnInsert: record }, { upsert: true, session });
        counts[definition.collection][result.upsertedCount ? "inserted" : "existing"] += 1;
      }
    }
    return counts;
  };

  // A concurrent seed can win the same unique identity. Retry the whole aborted
  // transaction once; never swallow duplicate errors inside a transaction.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await database.connection.transaction(apply);
    } catch (error) {
      if (error instanceof SeedError) throw error;
      if (error.code === 11000 && attempt === 0) continue;
      throw new SeedError("Seed transaction failed; no seed records were committed. Counters may have advanced safely. Check Atlas, schema indexes and fixture identities before retrying.");
    }
  }
}
