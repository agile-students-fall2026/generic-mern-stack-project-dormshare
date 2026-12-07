import { connectDatabase } from "../database/connection.js";
import { createModels } from "../models/index.js";
import { demoFixtures } from "./fixtures.js";
import { seedDatabase } from "./index.js";
import { prepareFixtures, SeedError, seedDefinitions } from "./prepare.js";

export async function runSeed({
  env = process.env, fixtures = demoFixtures(), dryRun = false, backendStopped = false,
  connect = connectDatabase, modelsFactory = createModels,
} = {}) {
  const prepared = prepareFixtures(fixtures);
  if (dryRun) return {
    mode: "preview",
    counts: Object.fromEntries(seedDefinitions.map((definition) => [definition.collection, prepared[definition.source].length])),
    requiredModels: seedDefinitions.filter((definition) => prepared[definition.source].length).map((definition) => definition.model),
  };
  if (!backendStopped) throw new SeedError("Stop the backend and pass --apply --backend-stopped before writing demo data.");
  let connection;
  try {
    connection = await connect({ uri: env.MONGODB_URI });
    return { mode: "applied", counts: await seedDatabase({ database: { connection, models: modelsFactory(connection) }, fixtures }) };
  } finally { await connection?.close(); }
}

export function seedOptions(args) {
  if (args.length === 1 && args[0] === "--dry-run") return { dryRun: true };
  if (args.length === 2 && new Set(args).size === 2 && args.includes("--apply") && args.includes("--backend-stopped")) {
    return { backendStopped: true };
  }
  throw new SeedError("Use --dry-run to preview, or --apply --backend-stopped after stopping the backend.");
}
