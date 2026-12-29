import assert from "node:assert/strict";
import { describe, it } from "mocha";
import { createWindowAdmission } from "../services/requestAdmission.js";
import { authenticatedWrites, createWriteAdmission } from "../middleware/authenticatedWrites.js";

const limited = (seconds) => (error) => error.status === 429 && error.retryAfter === seconds;

describe("Bounded rolling request admission", () => {
  it("fails closed when metadata is full without evicting active keys", () => {
    let time = 0;
    const admit = createWindowAdmission({ now: () => time, capacity: 2 });
    const rule = (key) => [{ key, limit: 2, windowMs: 60_000 }];
    admit(rule("first"));
    admit(rule("second"));
    assert.throws(() => admit(rule("third")), limited(60));
    admit(rule("first"));
    assert.throws(() => admit(rule("first")), limited(60));
    time = 60_000;
    assert.doesNotThrow(() => admit(rule("third")));
  });

  it("does not refill a window when the clock moves backwards", () => {
    let time = 60_000;
    const admit = createWindowAdmission({ now: () => time });
    const rule = [{ key: "fixture", limit: 1, windowMs: 60_000 }];
    admit(rule);
    time = 0;
    assert.throws(() => admit(rule), limited(60));
    time = 120_000;
    assert.doesNotThrow(() => admit(rule));
  });
});

describe("Authenticated write budgets", () => {
  it("covers all mutation methods while leaving reads and unauthenticated calls alone", () => {
    const charged = [];
    const request = {
      authenticatedUserId: "fixture-student", ip: "fixture-ip",
      app: { locals: { writeAdmission: (input) => charged.push(input) } },
    };
    let continued = 0;
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "GET", "HEAD", "OPTIONS"]) {
      authenticatedWrites({ ...request, method }, {}, () => { continued += 1; });
    }
    authenticatedWrites({ ...request, authenticatedUserId: undefined, method: "POST" }, {}, () => { continued += 1; });
    assert.equal(continued, 8);
    assert.deepEqual(charged, Array.from({ length: 4 }, () => ({ userId: "fixture-student", ip: "fixture-ip" })));
  });

  it("limits one user across IPs, preserves other users and expires minute limits", () => {
    let time = 0;
    const admit = createWriteAdmission({ now: () => time });
    for (let attempt = 0; attempt < 120; attempt += 1) {
      admit({ userId: "one-student", ip: `fixture-${attempt}` });
    }
    assert.throws(() => admit({ userId: "one-student", ip: "new-fixture" }), limited(60));
    assert.doesNotThrow(() => admit({ userId: "another-student", ip: "new-fixture" }));
    time = 60_000;
    assert.doesNotThrow(() => admit({ userId: "one-student", ip: "new-fixture" }));
  });

  it("bounds sustained writes by one account over the hour", () => {
    let time = 0;
    const admit = createWriteAdmission({ now: () => time });
    for (let batch = 0; batch < 10; batch += 1) {
      time = batch * 60_000;
      for (let attempt = 0; attempt < 100; attempt += 1) admit({ userId: "one-student", ip: "fixture" });
    }
    time = 10 * 60_000;
    assert.throws(() => admit({ userId: "one-student", ip: "fixture" }), limited(3000));
    time = 60 * 60_000;
    assert.doesNotThrow(() => admit({ userId: "one-student", ip: "fixture" }));
  });

  it("bounds one IP across users and global work across IPs", () => {
    const perIp = createWriteAdmission({ now: () => 0 });
    for (let attempt = 0; attempt < 600; attempt += 1) perIp({ userId: `student-${attempt}`, ip: "fixture" });
    assert.throws(() => perIp({ userId: "next-student", ip: "fixture" }), limited(60));
    const global = createWriteAdmission({ now: () => 0 });
    for (let attempt = 0; attempt < 1200; attempt += 1) {
      global({ userId: `student-${attempt}`, ip: `fixture-${attempt}` });
    }
    assert.throws(() => global({ userId: "next-student", ip: "another-fixture" }), limited(60));
  });
});
