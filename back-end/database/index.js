import { createModels } from "../models/index.js";
import { createIdAllocator, initializeCounters, reserveIds } from "./allocateId.js";

export async function createDatabase(connection) {
  const models = createModels(connection);
  await Promise.all(Object.values(models).map((model) => model.init()));
  await initializeCounters(connection, models.Counter);
  return {
    connection, models,
    allocateId: createIdAllocator(models.Counter),
    reserveIds: (sequence, minimum) => reserveIds(models.Counter, sequence, minimum),
  };
}
