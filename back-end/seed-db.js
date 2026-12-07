import { fileURLToPath } from "node:url";
import { loadEnvironment } from "./config.js";
import { SeedError } from "./seed/prepare.js";
import { runSeed, seedOptions } from "./seed/runSeed.js";

loadEnvironment({ directory: fileURLToPath(new URL(".", import.meta.url)) });
try {
  const result = await runSeed(seedOptions(process.argv.slice(2)));
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error instanceof SeedError ? error.message : "Could not seed demo data. Check Atlas configuration, model registration and fixture compatibility.");
  process.exitCode = 1;
}
