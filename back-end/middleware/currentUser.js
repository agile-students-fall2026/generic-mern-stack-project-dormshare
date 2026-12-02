import { HttpError } from "../errors.js";

export async function currentUser(request, _response, next) {
  const authorization = request.get?.("authorization");
  request.authenticatedUserId = undefined;
  request.currentUserId = undefined;
  if (authorization === undefined) return next();
  const token = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(authorization)?.[1];
  if (!token || token.length > 4096) throw new HttpError(401, "Invalid or expired session.");
  const { sub, authVersion } = await request.app.locals.tokens.verify(token);
  const snapshot = await request.app.locals.accounts.findById(sub);
  const user = snapshot?.user;
  if (!user || user.authVersion !== authVersion || !["registered", "demo"].includes(user.kind) ||
      (user.kind === "registered" && !user.emailVerified) ||
      (user.kind === "demo" && process.env.NODE_ENV === "production")) {
    throw new HttpError(401, "Invalid or expired session.");
  }
  request.accountSnapshot = snapshot;
  request.authenticatedUserId = user.id;
  request.currentUserId = user.id;
  next();
}

export function requireUser(request, _response, next) {
  if (!request.authenticatedUserId) return next(new HttpError(401, "Sign in required."));
  next();
}
