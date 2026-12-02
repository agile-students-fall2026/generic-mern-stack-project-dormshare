import { once } from "node:events";
import { createApp } from "./app.js";
import { recoveryConfiguration } from "./config.js";
import { connectDatabase } from "./database/connection.js";
import { createDatabase } from "./database/index.js";
import { createTokenService } from "./services/tokens.js";

export async function startServer({
  env = process.env, connect = connectDatabase, databaseFactory = createDatabase,
  appFactory = createApp, logger = console,
} = {}) {
  const port = Number(env.PORT ?? 3001);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("PORT must be an integer from 0 to 65535.");
  const tokens = createTokenService({ secret: env.JWT_SECRET });
  let connection;
  let server;
  try {
    connection = await connect({ uri: env.MONGODB_URI, logger });
    const database = await databaseFactory(connection);
    const app = appFactory({
      database, tokens, recovery: recoveryConfiguration(env),
      demoLogin: env.DEMO_LOGIN_ENABLED === "true",
    });
    server = app.listen(port, "127.0.0.1");
    await once(server, "listening");
    let closing;
    return {
      app, server, database,
      close() {
        closing ??= (async () => {
          try {
            await new Promise((resolve, reject) => {
              const deadline = setTimeout(() => server.closeAllConnections(), 10000);
              deadline.unref();
              server.close((error) => {
                clearTimeout(deadline);
                if (error) reject(error);
                else resolve();
              });
            });
          } finally {
            await connection.close();
          }
        })();
        return closing;
      },
    };
  } catch {
    server?.close();
    await connection?.close().catch(() => {});
    throw new Error("Backend startup failed. Check MONGODB_URI, Atlas access, database initialization and PORT.");
  }
}

export function installShutdownHandlers(runtime, { processObject = process, logger = console } = {}) {
  const stop = () => {
    runtime.close().catch(() => {
      logger.error("Backend shutdown failed.");
      processObject.exitCode = 1;
    });
  };
  processObject.once("SIGINT", stop);
  processObject.once("SIGTERM", stop);
  return () => {
    processObject.removeListener("SIGINT", stop);
    processObject.removeListener("SIGTERM", stop);
  };
}
