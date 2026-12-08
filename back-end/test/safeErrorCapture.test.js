import assert from "node:assert/strict";
import express from "express";
import { it } from "mocha";
import { errorHandler } from "../middleware/errorHandler.js";
import { captureSafeErrors } from "./helpers/safeErrorCapture.js";
import { startTestServer } from "./helpers/server.js";

it("captures symbolic failure diagnostics without leaking private provider details", async () => {
  const app = express();
  app.get("/failure", (_request, _response, next) => {
    const error = Object.assign(new Error("mongodb+srv://hidden-value"), {
      name: "MongoServerError", code: 112, codeName: "WriteConflict",
      errorLabels: ["TransientTransactionError", "hidden-value"],
      stack: "MongoServerError: hidden-value\n    at work (/private/hidden-value/route.js:1:2)",
    });
    next(error);
  });
  app.use(errorHandler);
  const observed = captureSafeErrors(app);
  const server = await startTestServer(app);
  try {
    const response = await fetch(`${server.baseUrl}/failure`);
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "An unexpected error occurred." });
    assert.deepEqual(observed.get("GET:/failure"), {
      type: "MongoServerError", code: 112, codeName: "WriteConflict",
      labels: ["TransientTransactionError"], frames: ["route.js:1:2"],
    });
    assert.doesNotMatch(JSON.stringify([...observed]), /hidden-value|mongodb\+srv|\/private/);
  } finally { await server.close(); }
});
