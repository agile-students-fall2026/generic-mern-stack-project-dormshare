import { errorHandler } from "../../middleware/errorHandler.js";

// Test-only diagnostics. Keep API responses private and never capture messages,
// credentials, URIs, request bodies, rejected values or full stack paths.
export function captureSafeErrors(app, observed = new Map()) {
  const layer = app.router.stack.find((entry) => entry.handle === errorHandler);
  if (!layer) throw new Error("Expected the shared API error handler in the fixture app.");
  layer.handle = (error, request, response, next) => {
    observed.set(`${request.method}:${request.path}`, {
      type: /^[A-Za-z]+Error$/.test(error.name ?? "") ? error.name : "Error",
      ...(Number.isInteger(error.code) ? { code: error.code } : {}),
      ...(/^[A-Za-z0-9_]{1,60}$/.test(error.codeName ?? "") ? { codeName: error.codeName } : {}),
      labels: ["TransientTransactionError", "UnknownTransactionCommitResult", "RetryableWriteError"]
        .filter((label) => error.hasErrorLabel?.(label) || error.errorLabels?.includes(label)),
      frames: (error.stack?.split("\n").slice(1, 7) ?? [])
        .map((line) => line.match(/([A-Za-z0-9_.-]+\.[cm]?js:\d+:\d+)\)?$/)?.[1]).filter(Boolean),
    });
    return errorHandler(error, request, response, next);
  };
  return observed;
}
