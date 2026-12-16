import { describe, it } from "mocha";
import { expect } from "chai";
import { mockBookings } from "../routes/bookings.js";

describe("Notification event timestamps", () => {
  it("records a full timestamp when a booking is created", async () => {
    const data = { rentals: [], listings: [] };
    const store = mockBookings(data);
    const before = Date.now();

    const booking = await store.create({ status: "requested" });

    expect(booking.notificationEventAt).to.be.a("string");
    expect(Date.parse(booking.notificationEventAt)).to.be.at.least(before);
    expect(Date.parse(booking.notificationEventAt)).to.be.at.most(Date.now());
    expect(data.rentals[0].notificationEventAt)
      .to.equal(booking.notificationEventAt);
  });

  it("preserves an extension decision timestamp after a later transition", async () => {
    const rental = {
      id: 1,
      status: "extension_requested",
      extensionRequest: { newEndDate: "2031-01-05", status: "pending" },
    };
    const data = { rentals: [rental], listings: [] };
    const store = mockBookings(data);

    const answered = await store.transition(rental, "extension_requested", {
      status: "active",
      extensionRequest: { newEndDate: "2031-01-05", status: "approved" },
    });

    const resolvedAt = answered.extensionRequest.resolvedAt;
    expect(resolvedAt).to.match(/^\d{4}-\d{2}-\d{2}T.*Z$/);
    expect(Number.isNaN(Date.parse(resolvedAt))).to.equal(false);

    await store.transition(rental, "active", { status: "completed" });

    expect(data.rentals[0].extensionRequest.resolvedAt).to.equal(resolvedAt);
  });

  it("does not record a timestamp for a rejected transition", async () => {
    const rental = { id: 1, status: "active" };
    const store = mockBookings({ rentals: [rental], listings: [] });

    const result = await store.transition(rental, "requested", {
      status: "confirmed",
    });

    expect(result).to.equal(null);
    expect(rental.notificationEventAt).to.equal(undefined);
  });
});
