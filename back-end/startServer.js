import { once } from "node:events";
import { isIP } from "node:net";
import { createApp } from "./app.js";
import { recoveryConfiguration } from "./config.js";
import { connectDatabase } from "./database/connection.js";
import { createDatabase } from "./database/index.js";
import { createTokenService } from "./services/tokens.js";
import { listingPhotoConfiguration } from "./services/cloudinaryPhotos.js";

// Number of reverse proxies in front of Express (1 for host Nginx, #262). Only a small count is
// accepted: "true" or a wide range would let any client choose its own address.
function parseTrustProxy(value) {
  if (value === undefined || value === "") return false;
  if (!/^[1-9]$/.test(value)) {
    throw new Error("TRUST_PROXY must be the number of reverse proxies in front of Express, from 1 to 9. Leave it empty when there is none.");
  }
  return Number(value);
}

export async function startServer({
  env = process.env, connect = connectDatabase, databaseFactory = createDatabase,
  appFactory = createApp, logger = console,
} = {}) {
  const port = Number(env.PORT || 3001);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("PORT must be an integer from 0 to 65535.");
  // Loopback by default so local development stays private. The Docker image sets
  // HOST=0.0.0.0, and Compose publishes the port on the host's loopback only (#270).
  const host = env.HOST || "127.0.0.1";
  if (!isIP(host)) throw new Error("HOST must be an IP address, such as 127.0.0.1 or 0.0.0.0.");
  const trustProxy = parseTrustProxy(env.TRUST_PROXY);
  const tokens = createTokenService({ secret: env.JWT_SECRET });
  const photoStorage = listingPhotoConfiguration(env);
  let connection;
  let server;
  try {
    connection = await connect({ uri: env.MONGODB_URI, logger });
    const database = await databaseFactory(connection);
    const app = appFactory({
      database, tokens, recovery: recoveryConfiguration(env),
      demoLogin: env.DEMO_LOGIN_ENABLED === "true", trustProxy, uploadsDir: env.UPLOADS_DIR || undefined, photoStorage,
    });
    server = app.listen(port, host);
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
    throw new Error("Backend startup failed. Check MONGODB_URI, Atlas access, database initialization, HOST and PORT.");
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
