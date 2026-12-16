import { describe, it } from "mocha";
import { expect } from "chai";
import express from "express";
import { Mongoose } from "mongoose";
import { listingSchema } from "../models/listing.js";
import { createRenterDashboardRouter } from "../routes/renterDashboard.js";
import { startTestServer } from "./helpers/server.js";

// A real Listing model with no connection (so its public toJSON runs) and fake queries,
// so nothing here can reach a database.
const Listing = new Mongoose().model("Listing", listingSchema, "listings");
const stored = {
  _id: "64b000000000000000000001", __v: 0, createdAt: new Date(), updatedAt: new Date(),
  id: 5, ownerId: "owner-1", title: "Projector", category: "electronics", description: "HD projector",
  price: 5, image: "/p.png", rentalTerms: "Return clean", status: "published",
};
const PUBLIC_KEYS = ["category", "description", "id", "image", "ownerId", "price", "rentalTerms", "status", "title", "unavailableDates"];

describe("Saved item responses (#215)", () => {
  it("returns the public Listing shape for both the new save (201) and the repeat save (200), like GET", async () => {
    const saves = new Set();
    const app = express();
    app.locals.database = { models: {
      Listing: Object.assign(Listing, {
        findOne: () => ({ lean: async () => ({ ...stored }) }),
        find: () => ({ sort: async () => [Listing.hydrate({ ...stored })] }),
      }),
      SavedItem: {
        create: async ({ listingId }) => {
          if (saves.has(listingId)) throw Object.assign(new Error("duplicate"), { code: 11000 });
          saves.add(listingId);
        },
        find: () => ({ select: () => ({ lean: async () => [...saves].map((listingId) => ({ listingId })) }) }),
      },
    } };
    app.use(express.json());
    app.use((request, _response, next) => { request.currentUserId = "student-2"; request.authenticatedUserId = "student-2"; next(); });
    app.use("/api", createRenterDashboardRouter());
    const server = await startTestServer(app);
    try {
      const post = () => fetch(`${server.baseUrl}/api/saved-items`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ listingId: 5 }),
      });
      const first = await post();
      const second = await post();
      const listed = await (await fetch(`${server.baseUrl}/api/saved-items`)).json();

      expect([first.status, second.status]).to.deep.equal([201, 200]);
      for (const body of [await first.json(), await second.json()]) {
        expect(Object.keys(body).sort()).to.deep.equal(PUBLIC_KEYS);
        expect(body).to.deep.equal(listed[0]);
      }
    } finally { await server.close(); }
  });
});
