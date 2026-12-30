import { validEmail } from "../services/email.js";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { HttpError } from "../errors.js";
import { Router } from "express";
import { body } from "express-validator";
import { validateRequest } from "../middleware/validateRequest.js";
import { chatStore } from "../services/conversations.js";
import { publicDisplayName } from "../services/publicUser.js";

export const accountRouter = Router();
const fail = (res, status, error) => res.status(status).json({ error });
const profile = (user) => user.kind === "demo" ? {
  id: user.id, email: "", displayName: publicDisplayName(user), campusArea: user.campusArea ?? "",
  emailVerified: false, isDemo: true,
} : Object.fromEntries(["id", "email", "displayName", "campusArea", "emailVerified"].map((key) => [key, user[key]]));
const emailRule = () => body("email").isString().bail().trim().toLowerCase().custom(validEmail);
const passwordRule = () => body("password").isString().bail().custom((value) => value.length >= 8 && value.length <= 128);
const textRule = (field) => body(field).isString().bail().trim().custom((value) => value.length > 0 && value.length <= 80);

async function session(request, user) {
  const token = await request.app.locals.tokens.issue(user);
  return { user: profile(user), token };
}

async function requireAccount(request, response, next) {
  response.set("Cache-Control", "no-store");
  if (!request.authenticatedUserId) return fail(response, 401, "Sign in required.");
  const snapshot = request.accountSnapshot ?? await request.app.locals.accounts.findById(request.authenticatedUserId);
  if (!snapshot) return fail(response, 401, "Account not found.");
  request.accountUser = snapshot.user;
  next();
}

accountRouter.get("/auth/demo-users", async (request, response) => {
  if (!request.app.locals.demoLoginEnabled) return fail(response, 404, "Demo sign-in is unavailable.");
  const users = await request.app.locals.accounts.demoUsers();
  if (!users.length) return response.json([]);
  // Bookings are counted in MongoDB once the Booking model is registered (#207, #219).
  const Booking = request.app.locals.database?.models?.Booking;
  const data = Booking ? null : await request.app.locals.mockDataStore.load();
  const borrowed = (userId) => Booking
    ? Booking.countDocuments({ borrowerId: userId })
    : data.rentals.filter((rental) => rental.borrowerId === userId).length;
  const chats = chatStore(request.app);
  response.json(await Promise.all(users.map(async (user) => ({
    id: user.id, displayName: publicDisplayName(user),
    borrowedRentals: await borrowed(user.id),
    conversations: await chats.countFor(user.id),
  }))));
});

accountRouter.post("/auth/demo-login", async (request, response) => {
  if (!request.app.locals.demoLoginEnabled) return fail(response, 404, "Demo sign-in is unavailable.");
  const { userId } = request.body ?? {};
  if (typeof userId !== "string" || !userId.trim()) return fail(response, 400, "Choose a sample user.");
  const snapshot = await request.app.locals.accounts.findById(userId);
  if (snapshot?.user.kind !== "demo") return fail(response, 404, "Sample user not found.");
  response.json(await session(request, snapshot.user));
});

accountRouter.post("/auth/signup", validateRequest([textRule("fullName"), emailRule(), passwordRule()], {
  message: "Enter a valid name, email address, and password (8-128 characters).",
}), async (request, response) => {
  const verification = request.app.locals.verification;
  if (!verification.available()) throw new HttpError(503, "Email verification is temporarily unavailable. Try again later.");
  const { fullName: name, email, password } = request.validated.body;
  const protection = request.app.locals.authProtection;
  protection.attempt("signup", { email, ip: request.ip });
  const user = { id: `account-${randomBytes(8).toString("hex")}`, kind: "registered", authVersion: 0,
    name, displayName: name, email, campusArea: "", emailVerified: false };
  const salt = randomBytes(16).toString("hex");
  const snapshot = await request.app.locals.accounts.create(user, { salt, hash: await protection.hash(password, salt) });
  let result;
  try { result = await verification.request({ email, ip: request.ip }); }
  catch (error) { result = { delivery: "failed", retryAfterSeconds: error.retryAfter ?? 60 }; }
  response.status(201).json({ user: profile(snapshot.user), verification: {
    delivery: result.delivery === "sent" ? "sent" : "failed", retryAfterSeconds: result.retryAfterSeconds,
  } });
});

accountRouter.post("/auth/verify", async (request, response) => {
  const { email, code } = request.body ?? {};
  response.json(await request.app.locals.verification.verify({ email, code, ip: request.ip }));
});

accountRouter.post("/auth/resend-verification", validateRequest([emailRule()], {
  message: "Enter a valid email address.",
}), async (request, response) => {
  response.status(202).json(await request.app.locals.verification.resend({
    email: request.validated.body.email, ip: request.ip,
  }));
});

accountRouter.post("/auth/login", async (request, response) => {
  const email = typeof request.body?.email === "string" ? request.body.email.trim().toLowerCase() : "";
  const password = request.body?.password;
  const protection = request.app.locals.authProtection;
  protection.attempt("login", { email, ip: request.ip });
  if (!validEmail(email) || typeof password !== "string" || password.length > 128) {
    return fail(response, 401, "Invalid email or password.");
  }
  const accounts = request.app.locals.accounts;
  const snapshot = await accounts.findByEmail(email);
  const credentials = snapshot?.credentials;
  // Unknown accounts still perform bounded password work before the same 401.
  const hash = await protection.hash(password, credentials?.salt ?? "dormshare-missing-account");
  if (!credentials || !timingSafeEqual(hash, credentials.hash) ||
      !await accounts.isCurrent(snapshot)) return fail(response, 401, "Invalid email or password.");
  if (!snapshot.user.emailVerified) return fail(response, 403, "Verify your email first.");
  response.json(await session(request, snapshot.user));
});

accountRouter.get("/users/me", requireAccount, (request, response) => {
  response.json({ user: profile(request.accountUser) });
});

accountRouter.put("/users/me", requireAccount, async (request, response, next) => {
  if (request.accountUser.kind === "demo") return fail(response, 403, "Sample profiles cannot be edited.");
  next();
}, validateRequest([textRule("displayName"), textRule("campusArea")], {
  message: "Display name and neighborhood or pickup area are required (max 80 characters).",
}), async (request, response) => {
  const snapshot = await request.app.locals.accounts.updateProfile(request.authenticatedUserId, request.validated.body);
  if (!snapshot) return fail(response, 401, "Account not found.");
  response.json({ user: profile(snapshot.user) });
});
