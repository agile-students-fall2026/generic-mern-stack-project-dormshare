import { fileURLToPath } from "node:url";
import { loadEnvironment } from "./config.js";
import { connectDatabase } from "./database/connection.js";

loadEnvironment({ directory: fileURLToPath(new URL(".", import.meta.url)) });
let connection;
try {
  connection = await connectDatabase({ uri: process.env.MONGODB_URI });
  await connection.db.command({ ping: 1 });
  console.log("Successfully connected to MongoDB Atlas.");
} catch {
  console.error("Could not connect. Set MONGODB_URI to an Atlas URI with a database name and check Atlas network access.");
  process.exitCode = 1;
} finally {
  await connection?.close();
}
