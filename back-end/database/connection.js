import mongoose from "mongoose";

export class DatabaseError extends Error {
  constructor(message = "Database is temporarily unavailable.") {
    super(message);
    this.name = "DatabaseError";
    this.code = "DATABASE_UNAVAILABLE";
    this.status = 503;
  }
}

// Require an explicit Atlas database, rather than silently using `test` or a
// developer's local MongoDB. Never expose the URI or driver diagnostics.
export function atlasDatabaseName(uri) {
  try {
    const parsed = new URL(uri);
    const name = decodeURIComponent(parsed.pathname.slice(1));
    if (parsed.protocol !== "mongodb+srv:" ||
        !parsed.hostname.endsWith(".mongodb.net") ||
        !name || /[\s/\\."$\0]/.test(name) || ["admin", "local", "config"].includes(name)) {
      throw new Error();
    }
    return name;
  } catch {
    throw new DatabaseError("Set MONGODB_URI to an Atlas mongodb+srv URI with an explicit application database.");
  }
}

export async function connectDatabase({ uri, driver = mongoose, logger = console } = {}) {
  if (typeof uri !== "string" || !uri.trim()) {
    throw new DatabaseError("Add MONGODB_URI to back-end/.env before starting the backend.");
  }
  uri = uri.trim();
  atlasDatabaseName(uri);
  let connection;
  try {
    connection = driver.createConnection(uri, {
      serverSelectionTimeoutMS: 10000, connectTimeoutMS: 10000,
      maxPoolSize: 10, bufferCommands: false, autoCreate: false,
    });
    connection.on("error", () => logger.error("MongoDB connection error. Check Atlas availability and configuration."));
    connection.on("disconnected", () => logger.warn("MongoDB disconnected."));
    await connection.asPromise();
    return connection;
  } catch {
    await connection?.close().catch(() => {});
    throw new DatabaseError("Could not connect to MongoDB Atlas. Check MONGODB_URI and Atlas network access.");
  }
}
