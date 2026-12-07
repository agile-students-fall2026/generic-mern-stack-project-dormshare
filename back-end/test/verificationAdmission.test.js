import assert from "node:assert/strict";
import { describe, it } from "mocha";
import { createVerification } from "../services/verification.js";
import { memoryVerificationRepository } from "./helpers/verificationRepository.js";

const secret = "Synthetic signup admission privacy secret 239";
const confirmation = { message: "If this email needs verification, a code will be sent.", retryAfterSeconds: 60 };
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

function harness(kind, provider = "success") {
  const users = kind === "unknown" ? [] : Array.from({ length: 24 }, (_, index) => ({
    id: `account-admission-${index}`, kind: "registered", email: `admission-${index}@nyu.edu`,
    displayName: "Synthetic student", campusArea: "", emailVerified: kind === "verified",
  }));
  const repository = memoryVerificationRepository(users);
  const gate = deferred();
  let time = 1000000;
  let delivered = 0;
  let sequence = 0;
  const rebuild = () => createVerification({ repository, secret, now: () => time,
    generateCode: () => String(++sequence).padStart(6, "0"), deliver: async () => {
      delivered += 1;
      if (provider === "failure") throw new Error("Synthetic delivery failure");
      if (provider === "held") await gate.promise;
    } });
  return { repository, rebuild, advance: value => { time += value; }, release: gate.resolve,
    delivered: () => delivered, input: index => ({ email: `admission-${index}@nyu.edu`, ip: `synthetic-admission-ip-${index}` }) };
}

describe("Signup public admission privacy (#240 review)", () => {
  for (const [kind, provider] of [["unknown", "success"], ["verified", "success"],
    ["eligible", "success"], ["eligible", "failure"], ["eligible", "held"]]) {
    it(`holds the same public reservations for ${kind} addresses with ${provider} delivery`, async () => {
      const h = harness(kind, provider);
      const services = [];
      try {
        for (let index = 0; index < 20; index += 1) {
          const service = h.rebuild();
          services.push(service);
          assert.deepEqual(await service.resend(h.input(index)), confirmation);
          if (provider !== "held") await service.idle();
          else await new Promise(resolve => setImmediate(resolve));
        }
        await assert.rejects(h.rebuild().resend(h.input(20)), { status: 503 });
        assert.equal(h.repository.control.admissions?.length, 20);
        assert.equal(h.delivered(), kind === "eligible" ? 20 : 0);
        h.advance(24999);
        await assert.rejects(h.rebuild().resend(h.input(21)), { status: 503 });
        h.advance(1);
        const afterExpiry = h.rebuild();
        services.push(afterExpiry);
        assert.deepEqual(await afterExpiry.resend(h.input(22)), confirmation);
        assert.equal(h.repository.control.admissions.length, 1);
        if (provider === "held") {
          // Refill past 45 logical seconds without expiring wall-clock leases.
          h.advance(25000);
          const nextWindow = h.rebuild();
          services.push(nextWindow);
          assert.deepEqual(await nextWindow.resend(h.input(23)), confirmation);
          await new Promise(resolve => setImmediate(resolve));
          assert.equal(h.repository.control.jobs.length, 20);
          assert.equal(h.delivered(), 20);
        }
      } finally { h.release(); await Promise.all(services.map(service => service.idle())); }
    });
  }

  it("keeps public admission independent of private lease saturation", async () => {
    const h = harness("eligible");
    const service = h.rebuild();
    const leases = Array.from({ length: 20 }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, expiresAt: Date.now() + 45000,
    }));
    h.repository.control.jobs.push(...leases);
    const before = structuredClone(h.repository.control.jobs);
    const usersBefore = structuredClone([...h.repository.accounts.values()]);
    for (const index of [0, 1]) assert.deepEqual(await service.resend(h.input(index)), confirmation);
    await service.idle();
    assert.equal(h.delivered(), 0);
    assert.deepEqual(h.repository.control.jobs, before);
    assert.equal(h.repository.control.admissions.length, 2);
    assert.deepEqual([...h.repository.accounts.values()], usersBefore);
  });
});
