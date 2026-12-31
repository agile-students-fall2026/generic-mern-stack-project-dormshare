import { extname, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { referencePhotoRedirects } from "../shared/referencePhotoRedirects.mjs";
import { currentUser, requireUser } from "./middleware/currentUser.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { authenticatedWrites, createWriteAdmission } from "./middleware/authenticatedWrites.js";
import { noStore, securityHeaders } from "./middleware/securityHeaders.js";
import { bookingsRouter } from "./routes/bookings.js";
import { conversationsRouter } from "./routes/conversations.js";
import { handoffRouter } from "./routes/handoff.js";
import { itemRequestsRouter } from "./routes/itemRequests.js";
import { mockDataRouter } from "./routes/mockData.js";
import { ownerListingsRouter } from "./routes/ownerListings.js";
import { ownerDashboardRouter } from "./routes/ownerDashboard.js";
import { createRecoveryRouter } from "./routes/passwordRecovery.js";
import { publicListingsRouter } from "./routes/publicListings.js";
import { quickBorrowRouter } from "./routes/quickBorrow.js";
import { requestsBoardRouter } from "./routes/requestsBoard.js";
import { communityRulesRouter, reportsRouter } from "./routes/reports.js";
import { createRenterDashboardRouter } from "./routes/renterDashboard.js";
import { createMemoryStore } from "./services/mockData.js";
import { createRecovery } from "./services/recovery.js";
import { createPersistedRecovery } from "./services/persistedRecovery.js";
import { createVerification } from "./services/verification.js";
import { accountRouter } from "./routes/accounts.js";
import { reviewsRouter } from "./routes/reviews.js";
import { createNotificationsRouter } from "./routes/notifications.js";
import { createAccounts } from "./services/accounts.js";
import { createAuthProtection } from "./services/authProtection.js";
import { createAccountDirectory } from "./services/accountDirectory.js";
import { createListingPhotos, photoUrlPrefix } from "./services/listingPhotos.js";

const frontendDist = fileURLToPath(new URL("../front-end/dist/", import.meta.url));
const listingImages = fileURLToPath(
  new URL("../front-end/public/listing-images/", import.meta.url),
);
// Runtime uploads (#290). Production sets UPLOADS_DIR to a mounted host folder that survives
// restarts, redeployments and rollbacks; this default is for local development only.
const defaultUploads = fileURLToPath(new URL("../uploads/", import.meta.url));

export function createApp({ store = createMemoryStore(), recovery, verification, demoLogin = false, database, accounts, tokens, trustProxy = false, frontendFolder = frontendDist, uploadsDir = defaultUploads, photoStorage = {}, authProtection = createAuthProtection(), writeAdmission = createWriteAdmission() } = {}) {
  if (typeof tokens?.issue !== "function" || typeof tokens?.verify !== "function") throw new Error("Configure the JWT token service before creating the app.");
  const app = express();
  app.disable("x-powered-by");
  app.use(securityHeaders);
  app.use("/api", noStore);
  // Behind exactly this many reverse proxies (host Nginx, #262), request.ip is the client
  // address the proxy saw. Off by default so a direct client cannot spoof X-Forwarded-For.
  if (trustProxy) app.set("trust proxy", trustProxy);
  app.locals.tokens = tokens;
  app.locals.listingPhotos = createListingPhotos({ ...photoStorage, directory: uploadsDir });
  app.locals.database = database;
  app.locals.auth = { credentials: new Map() };
  app.locals.authProtection = authProtection;
  app.locals.writeAdmission = writeAdmission;
  if (database && !database.models?.User && !accounts) throw new Error("Register the shared User model before creating the app.");
  app.locals.accounts = accounts ?? createAccounts({ User: database?.models.User, store, auth: app.locals.auth });
  app.locals.mockDataStore = app.locals.accounts.persistent ? createAccountDirectory(store, app.locals.accounts) : store;
  app.locals.demoLoginEnabled = demoLogin === true && process.env.NODE_ENV !== "production";
  const recoveryFactory = database || app.locals.accounts.persistent ? createPersistedRecovery : createRecovery;
  app.locals.recovery = recoveryFactory({ ...recovery, database, accounts: app.locals.accounts });
  app.locals.verification = verification ?? createVerification({ ...recovery, database });
  app.use("/api", (_request, response, next) => {
    if (database && database.connection.readyState !== 1) {
      return response.status(503).json({ error: "Database is temporarily unavailable." });
    }
    next();
  });
  app.use(express.json());
  app.use("/api/auth", createRecoveryRouter(app.locals.recovery));
  app.use("/api", currentUser, authenticatedWrites);
  app.use("/api", accountRouter);
  app.use("/api", reviewsRouter);
  app.use("/api", createNotificationsRouter());

  app.get("/api/health", (_request, response) => {
    response.json({ status: "ok" });
  });
  app.use("/api", mockDataRouter);
  app.use("/api", createRenterDashboardRouter());
  app.use("/api/bookings", requireUser, bookingsRouter);
  app.use("/api/handoff", requireUser, handoffRouter);
  app.use("/api/listings", ownerListingsRouter);
  app.use("/api/listings", publicListingsRouter);
  app.use("/api/owner", requireUser, ownerDashboardRouter);
  app.use("/api/conversations", requireUser, conversationsRouter);
  app.use("/api/item-requests", requireUser, itemRequestsRouter);
  app.use("/api/quick-borrow", requireUser, quickBorrowRouter);
  app.use("/api/requests-board", requireUser, requestsBoardRouter);
  app.use("/api/reports", requireUser, reportsRouter);
  app.use("/api/community-rules", communityRulesRouter);
  app.use("/api", (_request, response) => {
    response.status(404).json({ error: "API route not found." });
  });
  // Cloud photos retain their app URL, so existing cards and remove controls still work.
  if (app.locals.listingPhotos.publicUrl) {
    app.get(`${photoUrlPrefix}:name`, (request, response) => {
      const url = app.locals.listingPhotos.publicUrl(`${photoUrlPrefix}${request.params.name}`);
      if (!url) return response.sendStatus(404);
      response.set("Cache-Control", "no-cache").redirect(302, url);
    });
    app.use(photoUrlPrefix.slice(0, -1), (_request, response) => response.sendStatus(404));
  } else app.use(photoUrlPrefix.slice(0, -1), express.static(app.locals.listingPhotos.folder, {
    index: false, dotfiles: "ignore", maxAge: "365d", immutable: true,
    setHeaders: (response) => response.set("X-Content-Type-Options", "nosniff"),
  }), (_request, response) => { response.sendStatus(404); });
  app.use((request, response, next) => {
    const path = request.originalUrl.split("?")[0];
    if (!["GET", "HEAD"].includes(request.method) || !Object.hasOwn(referencePhotoRedirects, path)) return next();
    response.set("Cache-Control", "no-cache").redirect(302, referencePhotoRedirects[path]);
  });
  app.use("/listing-images", express.static(listingImages), (_request, response) => {
    response.sendStatus(404);
  });
  app.use(express.static(frontendFolder, { setHeaders: frontendCacheHeaders(frontendFolder) }));
  // Deep links such as /inbox load the app shell; React Router picks the page.
  app.get("/{*path}", (request, response, next) => {
    if (extname(request.path) || !request.accepts("html")) return next();

    response.sendFile("index.html", { root: frontendFolder, headers: { "Cache-Control": "no-cache" } }, (error) => {
      if (error?.code === "ENOENT") return next();
      if (error) next(error);
    });
  });
  app.use(errorHandler);

  return app;
}

// Vite puts a content hash in every file name under assets/, so a changed file always
// gets a new URL and browsers may keep these for a year. index.html and other unhashed
// files are revalidated on each visit so a new deploy shows up right away (#263).
function frontendCacheHeaders(root) {
  return (response, file) => {
    const hashed = relative(root, file).split(sep)[0] === "assets";
    response.set("Cache-Control", hashed ? "public, max-age=31536000, immutable" : "no-cache");
  };
}
