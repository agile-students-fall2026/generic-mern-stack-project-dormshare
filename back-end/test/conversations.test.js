import { afterEach, beforeEach, describe, it } from "mocha";
import { expect } from "chai";
import { createTestApp as createApp, fixtureToken } from "./helpers/app.js";
import { mockData } from "./fixtures.js";
import { startTestServer } from "./helpers/server.js";

const invalidStart = (errors) => ({ error: "Invalid conversation details.", errors });

describe("Conversation and message routes (#102)", () => {
  let data;
  let server;
  let ownerToken;

  beforeEach(async () => {
    data = mockData();
    data.users.push({ id: "student-3", name: "Another student" });
    data.conversations.push(
      {
        id: 2, listingId: 1, participantIds: ["student-2", "owner-1"],
        messages: [{ id: 2, senderId: "student-2", type: "text", text: "Still free?", sentAt: "2026-11-05T09:00:00Z" }],
      },
      {
        id: 3, listingId: 1, participantIds: ["student-2", "student-3"],
        messages: [{ id: 7, senderId: "student-3", type: "text", text: "Private.", sentAt: "2026-11-06T09:00:00Z" }],
      },
    );
    const app = createApp({ store: { load: async () => data } });
    ownerToken = await fixtureToken(app, "owner-1");
    server = await startTestServer(app);
  });

  afterEach(async () => { await server?.close(); });

  // The current user is always owner-1. The identity header checks that it is ignored.
  async function request(method, path, body) {
    const response = await fetch(`${server.baseUrl}/api/conversations${path}`, {
      method,
      headers: { authorization: `Bearer ${ownerToken}`, "content-type": "application/json", "x-user-id": "student-3" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  describe("GET /api/conversations", () => {
    it("returns only the current user's conversations, newest message first", async () => {
      const { status, body } = await request("GET", "");
      expect(status).to.equal(200);
      expect(body.map((conversation) => conversation.id)).to.deep.equal([2, 1]);
      expect(body[0]).to.deep.equal({ ...data.conversations[1], availability: "available" });
    });

    // Read fresh on every inbox load, so a change by the other person shows right away.
    const availabilityOf = async (id) => (await request("GET", "")).body.find((chat) => chat.id === id).availability;

    it("marks chats whose listing is paused, a draft or gone, and clears it once republished", async () => {
      expect(await availabilityOf(2)).to.equal("available");
      for (const status of ["paused", "draft"]) {
        data.listings[0].status = status;
        expect(await availabilityOf(2), status).to.equal("listing_unavailable");
      }
      data.listings[0].status = "published";
      expect(await availabilityOf(2)).to.equal("available");
      data.listings = [];
      expect(await availabilityOf(2)).to.equal("listing_unavailable");
    });

    it("marks only the chat that answered a request once the requester closes it", async () => {
      expect(await availabilityOf(1)).to.equal("available");
      data.itemRequests[0].status = "closed";
      expect(await availabilityOf(1)).to.equal("request_closed");
      expect(await availabilityOf(2)).to.equal("available");
    });

    it("reports the taken-down listing first when the request is also closed", async () => {
      data.itemRequests[0].status = "closed";
      data.listings[0].status = "paused";
      expect(await availabilityOf(1)).to.equal("listing_unavailable");
    });

    it("gives direct chats no availability", async () => {
      data.conversations.push({
        id: 4, listingId: null, participantIds: ["owner-1", "student-3"],
        messages: [{ id: 8, senderId: "student-3", type: "text", text: "Hi", sentAt: "2026-11-07T09:00:00Z" }],
      });
      expect(await availabilityOf(4)).to.equal(null);
    });

    it("moves a conversation to the top after a new message", async () => {
      await request("POST", "/1/messages", { text: "Yes, it is." });
      const { body } = await request("GET", "");
      expect(body.map((conversation) => conversation.id)).to.deep.equal([1, 2]);
    });
  });

  describe("POST /api/conversations", () => {
    // Listing 1 (Desk lamp) is owner-1's own, with a completed booking by student-2.
    // Listing 5 belongs to student-2.
    beforeEach(() => {
      data.listings.push({ ...data.listings[0], id: 5, ownerId: "student-2", title: "Projector" });
    });

    it("starts a chat with the owner of a published listing", async () => {
      const { status, body } = await request("POST", "", { listingId: 5, participantId: "student-2", text: "  Is it free?  " });
      expect(status).to.equal(201);
      expect(body).to.deep.include({ id: 4, listingId: 5, participantIds: ["owner-1", "student-2"] });
      expect(body.messages).to.have.length(1);
      expect(body.messages[0]).to.include({ senderId: "owner-1", type: "text", text: "Is it free?" });
      expect(data.conversations.at(-1)).to.deep.equal(body);
    });

    it("opens an empty chat when no first message is sent", async () => {
      const { status, body } = await request("POST", "", { listingId: 5, participantId: "student-2" });
      expect(status).to.equal(201);
      expect(body.messages).to.deep.equal([]);
    });

    it("reuses the existing chat about the same listing", async () => {
      const { status, body } = await request("POST", "", { listingId: 1, participantId: "student-2", text: "Hi again" });
      expect(status).to.equal(200);
      expect(body.id).to.equal(1);
      expect(body.messages.at(-1).text).to.equal("Hi again");
      expect(data.conversations).to.have.length(3);
    });

    it("lets an owner message a student they have a booking with", async () => {
      data.rentals.push({ ...data.rentals[0], id: 102, borrowerId: "student-3", status: "confirmed" });
      const { status, body } = await request("POST", "", { listingId: 1, participantId: "student-3" });
      expect(status).to.equal(201);
      expect(body.participantIds).to.deep.equal(["owner-1", "student-3"]);
    });

    it("lets people with a booking message each other about a paused listing", async () => {
      data.listings.at(-1).status = "paused";
      data.rentals.push({ ...data.rentals[0], id: 103, listingId: 5, ownerId: "student-2", borrowerId: "owner-1" });
      expect((await request("POST", "", { listingId: 5, participantId: "student-2" })).status).to.equal(201);
    });

    for (const [name, setup, body] of [
      ["an owner messaging a student with no booking", () => {}, { listingId: 1, participantId: "student-3" }],
      ["a paused listing with no booking", () => { data.listings.at(-1).status = "paused"; }, { listingId: 5, participantId: "student-2" }],
      ["a student who isn't the listing owner", () => {}, { listingId: 5, participantId: "student-3" }],
    ]) {
      it(`returns 403 for ${name} and creates nothing`, async () => {
        setup();
        const { status, body: error } = await request("POST", "", body);
        expect(status).to.equal(403);
        expect(error.error).to.match(/owner of a published listing/);
        expect(data.conversations).to.have.length(3);
      });
    }

    for (const [name, body, status, error] of [
      // Shape errors come from the shared #200 validation: a summary plus one message per field.
      ["a missing listing ID", { participantId: "student-2" }, 400, invalidStart({ listingId: "A positive integer listingId is required." })],
      ["a string listing ID", { listingId: "5", participantId: "student-2" }, 400, invalidStart({ listingId: "A positive integer listingId is required." })],
      ["a missing participant", { listingId: 5 }, 400, invalidStart({ participantId: "participantId is required." })],
      ["a blank participant", { listingId: 5, participantId: "  " }, 400, invalidStart({ participantId: "participantId is required." })],
      ["non-string text", { listingId: 5, participantId: "student-2", text: 5 }, 400, invalidStart({ text: "Message text must be text." })],
      ["text over 1000 characters", { listingId: 5, participantId: "student-2", text: "a".repeat(1001) }, 400,
        invalidStart({ text: "Use at most 1000 characters." })],
      ["messaging yourself", { listingId: 1, participantId: "owner-1" }, 400, { error: "You cannot message yourself." }],
      ["an unknown listing", { listingId: 999, participantId: "student-2" }, 404, { error: "Listing not found." }],
      ["an unknown student", { listingId: 5, participantId: "nobody" }, 404, { error: "Student not found." }],
    ]) {
      it(`rejects ${name}`, async () => {
        const { status: actual, body: response } = await request("POST", "", body);
        expect(actual).to.equal(status);
        expect(response).to.deep.equal(error);
        expect(data.conversations).to.have.length(3);
      });
    }
  });

  describe("GET /api/conversations/:id", () => {
    it("returns a conversation the current user is part of", async () => {
      const { status, body } = await request("GET", "/1");
      expect(status).to.equal(200);
      expect(body).to.deep.equal({ ...data.conversations[0], availability: "available" });
    });

    it("returns 403 for another student's conversation", async () => {
      const { status, body } = await request("GET", "/3");
      expect(status).to.equal(403);
      expect(body).to.deep.equal({ error: "You can only open your own conversations." });
    });

    it("reads current listing availability when a retained chat refreshes", async () => {
      for (const status of ["paused", "draft", "published"]) {
        data.listings[0].status = status;
        expect((await request("GET", "/1")).body.availability).to.equal(status === "published" ? "available" : "listing_unavailable");
      }
      data.listings.splice(0);
      const chat = await request("GET", "/1");
      expect(chat.body.availability).to.equal("listing_unavailable");
      expect(chat.body.messages).to.deep.equal(data.conversations[0].messages);
      expect((await request("POST", "/1/messages", { text: "Thanks for the update." })).status).to.equal(201);
    });

    it("returns 404 for an unknown conversation", async () => {
      for (const id of ["999", "abc"]) {
        const { status, body } = await request("GET", `/${id}`);
        expect(status).to.equal(404);
        expect(body).to.deep.equal({ error: "Conversation not found." });
      }
    });
  });

  describe("POST /api/conversations/:id/messages", () => {
    it("adds a trimmed text message from the current user", async () => {
      const { status, body } = await request("POST", "/1/messages", { text: "  On my way.  " });
      expect(status).to.equal(201);
      expect(body).to.include({ senderId: "owner-1", type: "text", text: "On my way." });
      expect(new Date(body.sentAt).toISOString()).to.equal(body.sentAt);
      expect(data.conversations[0].messages.at(-1)).to.deep.equal(body);
      expect((await request("GET", "/1")).body.messages.at(-1)).to.deep.equal(body);
    });

    it("gives message IDs that are unique across all conversations", async () => {
      const first = await request("POST", "/1/messages", { text: "One" });
      const second = await request("POST", "/2/messages", { text: "Two" });
      expect([first.body.id, second.body.id]).to.deep.equal([8, 9]);
    });

    it("ignores a submitted sender, ID, type, or time", async () => {
      const { body } = await request("POST", "/1/messages", {
        text: "Hello", senderId: "student-2", id: 1, type: "offer", sentAt: "2000-01-01T00:00:00Z",
      });
      expect(body).to.include({ senderId: "owner-1", type: "text", id: 8 });
      expect(body.sentAt).to.not.equal("2000-01-01T00:00:00Z");
    });

    for (const [name, body] of [
      ["a missing body", undefined],
      ["missing text", {}],
      ["empty text", { text: "" }],
      ["spaces-only text", { text: "   " }],
      ["non-string text", { text: 5 }],
      ["an array body", ["Hello"]],
    ]) {
      it(`rejects ${name} without saving anything`, async () => {
        const { status, body: error } = await request("POST", "/1/messages", body);
        expect(status).to.equal(400);
        expect(error).to.deep.equal({ error: "Invalid message.", errors: { text: "Message text is required." } });
        expect(data.conversations[0].messages).to.have.length(1);
      });
    }

    it("accepts 1000 characters and rejects 1001 without saving", async () => {
      expect((await request("POST", "/1/messages", { text: ` ${"a".repeat(1000)} ` })).status).to.equal(201);
      const { status, body } = await request("POST", "/1/messages", { text: "a".repeat(1001) });
      expect(status).to.equal(400);
      expect(body).to.deep.equal({ error: "Invalid message.", errors: { text: "Use at most 1000 characters." } });
      expect(data.conversations[0].messages).to.have.length(2);
    });

    it("returns 403 for another student's conversation without saving", async () => {
      const { status } = await request("POST", "/3/messages", { text: "Hi" });
      expect(status).to.equal(403);
      expect(data.conversations[2].messages).to.have.length(1);
    });

    it("returns 404 for an unknown conversation", async () => {
      const { status, body } = await request("POST", "/999/messages", { text: "Hi" });
      expect(status).to.equal(404);
      expect(body).to.deep.equal({ error: "Conversation not found." });
    });
  });

  const offerDetails = () => ({ totalPrice: 12.345, startDate: "2099-01-10", endDate: "2099-01-12" });

  describe("POST /api/conversations/:id/offers", () => {
    it("adds a pending offer from the current user with the total rounded to cents", async () => {
      const { status, body } = await request("POST", "/1/offers", offerDetails());
      expect(status).to.equal(201);
      expect(body).to.include({
        id: 8, senderId: "owner-1", type: "offer", totalPrice: 12.35,
        startDate: "2099-01-10", endDate: "2099-01-12", status: "pending",
      });
      expect(data.conversations[0].messages.at(-1)).to.deep.equal(body);
    });

    for (const state of ["paused", "draft", "missing"]) it(`rejects a new offer for a ${state} listing without changing history`, async () => {
      const pending = { id: 20, senderId: "student-2", type: "offer", ...offerDetails(), status: "pending", sentAt: "2026-11-05T10:00:00Z" };
      data.conversations[0].messages.push(pending);
      if (state === "missing") data.listings.splice(0);
      else data.listings[0].status = state;
      const before = structuredClone(data.conversations[0].messages);
      const result = await request("POST", "/1/offers", offerDetails());
      expect(result.status).to.equal(409);
      expect(result.body).to.deep.equal({ error: "This listing is no longer available." });
      expect(data.conversations[0].messages).to.deep.equal(before);
      expect((await request("POST", "/1/offers/20/decline")).status).to.equal(200);
      expect(pending.status).to.equal("declined");
    });

    it("marks the previous pending offer as countered", async () => {
      const first = await request("POST", "/1/offers", offerDetails());
      const second = await request("POST", "/1/offers", { ...offerDetails(), totalPrice: 10 });
      const messages = data.conversations[0].messages;
      expect(messages.find((message) => message.id === first.body.id).status).to.equal("countered");
      expect(messages.find((message) => message.id === second.body.id).status).to.equal("pending");
    });

    it("ignores a submitted sender, ID, or status", async () => {
      const { body } = await request("POST", "/1/offers", {
        ...offerDetails(), senderId: "student-2", id: 1, status: "accepted",
      });
      expect(body).to.include({ senderId: "owner-1", id: 8, status: "pending" });
    });

    for (const [name, changes] of [
      ["a missing total", { totalPrice: undefined }],
      ["a negative total", { totalPrice: -1 }],
      ["a string total", { totalPrice: "12" }],
      ["a missing start date", { startDate: undefined }],
      ["an impossible date", { startDate: "2099-02-30" }],
      ["a wrongly formatted date", { endDate: "12/01/2099" }],
      ["an end date before the start", { endDate: "2099-01-09" }],
      ["an end date equal to the start", { endDate: "2099-01-10" }],
      ["a start date in the past", { startDate: "2000-01-01", endDate: "2000-01-03" }],
    ]) {
      it(`rejects ${name} without saving anything`, async () => {
        const { status } = await request("POST", "/1/offers", { ...offerDetails(), ...changes });
        expect(status).to.equal(400);
        expect(data.conversations[0].messages).to.have.length(1);
      });
    }

    it("rejects a missing body", async () => {
      expect((await request("POST", "/1/offers")).status).to.equal(400);
    });

    it("rejects a total that would round to Infinity without saving anything", async () => {
      const { status, body } = await request("POST", "/2/offers", { ...offerDetails(), totalPrice: 1e307 });
      expect(status).to.equal(400);
      expect(body).to.deep.equal({ error: "Offer total is too large." });
      expect(data.conversations[1].messages).to.have.length(1);
    });

    it("returns 403 for another student's conversation and 404 for an unknown one", async () => {
      expect((await request("POST", "/3/offers", offerDetails())).status).to.equal(403);
      expect((await request("POST", "/999/offers", offerDetails())).status).to.equal(404);
      expect(data.conversations[2].messages).to.have.length(1);
    });
  });

  describe("accepting and declining offers", () => {
    // student-2 offers owner-1 their own Desk lamp in conversation 2.
    let offer;

    beforeEach(() => {
      offer = {
        id: 20, senderId: "student-2", type: "offer", totalPrice: 9,
        startDate: "2099-01-10", endDate: "2099-01-12", status: "pending", sentAt: "2026-11-05T10:00:00Z",
      };
      data.conversations[1].messages.push(offer);
    });

    it("accepts the other student's offer as a confirmed booking", async () => {
      const { status, body } = await request("POST", "/2/offers/20/accept");
      expect(status).to.equal(201);
      expect(body.booking).to.deep.equal({
        id: 102, listingId: 1, ownerId: "owner-1", borrowerId: "student-2",
        startDate: "2099-01-10", endDate: "2099-01-12", status: "confirmed",
        terms: { pricePerDay: 5, rentalTerms: "Return clean.", message: "Terms agreed in chat." },
        totalPrice: 9, createdAt: body.booking.createdAt,
        notificationEventAt: body.booking.notificationEventAt,
        extensionRequest: null,
      });
      expect(body.booking.createdAt).to.match(/^\d{4}-\d{2}-\d{2}$/);
      expect(body.booking.notificationEventAt)
        .to.match(/^\d{4}-\d{2}-\d{2}T.*Z$/);
      expect(body.offer).to.include({ id: 20, status: "accepted", bookingId: 102 });
      expect(data.rentals.at(-1)).to.deep.equal(body.booking);
      expect(offer).to.deep.equal(body.offer);
    });

    it("declines the other student's offer without creating a booking", async () => {
      const { status, body } = await request("POST", "/2/offers/20/decline");
      expect(status).to.equal(200);
      expect(body).to.include({ id: 20, status: "declined" });
      expect(data.rentals).to.have.length(1);
    });

    for (const action of ["accept", "decline"]) {
      it(`returns 403 when you ${action} your own offer`, async () => {
        offer.senderId = "owner-1";
        const { status, body } = await request("POST", `/2/offers/20/${action}`);
        expect(status).to.equal(403);
        expect(body).to.deep.equal({ error: "You cannot answer your own offer." });
        expect(offer.status).to.equal("pending");
      });

      it(`returns 409 when you ${action} an offer that was already answered`, async () => {
        offer.status = "countered";
        const { status, body } = await request("POST", `/2/offers/20/${action}`);
        expect(status).to.equal(409);
        expect(body).to.deep.equal({ error: "Offer is already countered." });
        expect(data.rentals).to.have.length(1);
      });

      it(`returns 404 when you ${action} a text message or unknown offer`, async () => {
        for (const messageId of ["2", "999", "abc"]) {
          const { status, body } = await request("POST", `/2/offers/${messageId}/${action}`);
          expect(status).to.equal(404);
          expect(body).to.deep.equal({ error: "Offer not found." });
        }
      });

      it(`returns 403 when you ${action} in another student's conversation`, async () => {
        expect((await request("POST", `/3/offers/7/${action}`)).status).to.equal(403);
      });
    }

    it("cannot accept the same offer twice", async () => {
      expect((await request("POST", "/2/offers/20/accept")).status).to.equal(201);
      expect((await request("POST", "/2/offers/20/accept")).status).to.equal(409);
      expect(data.rentals).to.have.length(2);
    });

    it("gives two different offers accepted at the same moment different booking IDs", async () => {
      data.conversations.push({
        id: 4, listingId: 1, participantIds: ["student-3", "owner-1"],
        messages: [{ ...offer, id: 21, senderId: "student-3", startDate: "2099-02-10", endDate: "2099-02-12" }],
      });
      const results = await Promise.all([request("POST", "/2/offers/20/accept"), request("POST", "/4/offers/21/accept")]);
      expect(results.map((result) => result.status)).to.deep.equal([201, 201]);
      const ids = results.map((result) => result.body.booking.id);
      expect(new Set(ids).size).to.equal(2);
      expect(results.map((result) => result.body.offer.bookingId)).to.deep.equal(ids);
      expect(new Set(data.rentals.map((rental) => rental.id)).size).to.equal(data.rentals.length);
    });

    it("never reuses a booking ID reserved by an earlier acceptance", async () => {
      expect((await request("POST", "/2/offers/20/accept")).status).to.equal(201);
      const first = data.rentals.pop();
      offer.status = "pending";
      const { body } = await request("POST", "/2/offers/20/accept");
      expect(body.booking.id).to.be.greaterThan(first.id);
    });

    it("returns 409 and keeps the offer pending when its dates overlap a confirmed booking", async () => {
      data.rentals.push({ ...data.rentals[0], id: 150, status: "confirmed", startDate: "2099-01-11", endDate: "2099-01-15" });
      const { status, body } = await request("POST", "/2/offers/20/accept");
      expect(status).to.equal(409);
      expect(body).to.deep.equal({ error: "Those dates are unavailable for this listing." });
      expect(offer.status).to.equal("pending");
      expect(data.rentals).to.have.length(2);
    });

    it("confirms only one of two overlapping offers accepted at the same moment", async () => {
      data.conversations.push({
        id: 4, listingId: 1, participantIds: ["student-3", "owner-1"],
        messages: [{ ...offer, id: 21, senderId: "student-3", startDate: "2099-01-11", endDate: "2099-01-13" }],
      });
      const results = await Promise.all([request("POST", "/2/offers/20/accept"), request("POST", "/4/offers/21/accept")]);
      expect(results.map((result) => result.status).sort()).to.deep.equal([201, 409]);
      expect(data.rentals.filter((rental) => rental.status === "confirmed")).to.have.length(1);
      const pending = [offer, data.conversations[3].messages[0]].filter((message) => message.status === "pending");
      expect(pending).to.have.length(1);
    });

    it("returns 409 when the offer's dates have passed", async () => {
      Object.assign(offer, { startDate: "2000-01-01", endDate: "2000-01-03" });
      const { status, body } = await request("POST", "/2/offers/20/accept");
      expect(status).to.equal(409);
      expect(body).to.deep.equal({ error: "This offer's dates have already passed." });
      expect(offer.status).to.equal("pending");
    });

    it("returns 409 when the listing is no longer published", async () => {
      data.listings[0].status = "paused";
      const { status, body } = await request("POST", "/2/offers/20/accept");
      expect(status).to.equal(409);
      expect(body).to.deep.equal({ error: "This listing is no longer available." });
      expect(offer.status).to.equal("pending");
      expect(data.rentals).to.have.length(1);
    });
  });
});
