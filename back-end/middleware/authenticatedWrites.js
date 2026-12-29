import { createWindowAdmission } from "../services/requestAdmission.js";

const minute = 60_000;
const writeMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// Generous shared budgets cover every authenticated mutation, including new
// routes. These are per-process controls for the current single-instance service.
// They reset on restart and must become shared before adding multiple replicas.
export function createWriteAdmission({ now = Date.now } = {}) {
  const admit = createWindowAdmission({ now });
  return ({ userId, ip }) => admit([
    { key: "global", limit: 1200, windowMs: minute },
    { key: `ip:${String(ip ?? "")}`, limit: 600, windowMs: minute },
    { key: `user-minute:${userId}`, limit: 120, windowMs: minute },
    { key: `user-hour:${userId}`, limit: 1000, windowMs: 60 * minute },
  ]);
}

export function authenticatedWrites(request, _response, next) {
  if (request.authenticatedUserId && writeMethods.has(request.method)) {
    request.app.locals.writeAdmission({ userId: request.authenticatedUserId, ip: request.ip });
  }
  next();
}
