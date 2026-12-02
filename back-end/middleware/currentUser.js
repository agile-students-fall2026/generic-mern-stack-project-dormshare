export async function currentUser(request, response, next) {
  const authorization = request.get?.("authorization");
  const token = /^Bearer ([a-f0-9]{64})$/.exec(authorization ?? "")?.[1];
  const session = token
    ? request.app?.locals?.auth?.sessions?.get(token)
    : undefined;
  let userId = typeof session === "string" ? session : session?.userId;
  if (session && typeof session === "object") {
    const snapshot = await request.app.locals.accounts.findById(userId);
    if (!snapshot || snapshot.user.authVersion !== session.authVersion || snapshot.user.kind !== session.kind ||
        (process.env.NODE_ENV === "production" && snapshot.user.kind === "demo")) userId = undefined;
    else request.accountSnapshot = snapshot;
  }

  if (authorization !== undefined && !userId) {
    return response.status(401).json({ error: "Invalid or expired session." });
  }

  request.authenticatedUserId = userId;
  request.currentUserId = userId ?? "owner-1";
  next();
}
