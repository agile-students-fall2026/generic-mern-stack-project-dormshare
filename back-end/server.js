import { fileURLToPath } from "node:url";
import { loadEnvironment } from "./config.js";

loadEnvironment({ directory: fileURLToPath(new URL(".", import.meta.url)) });
const { startServer, installShutdownHandlers } = await import("./startServer.js");
try {
  const runtime = await startServer();
  installShutdownHandlers(runtime);
  console.log(`DormShare backend listening at http://127.0.0.1:${runtime.server.address().port}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
