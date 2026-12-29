import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "mocha";
import sharp from "sharp";
import { createTestApp as createApp, fixtureToken } from "./helpers/app.js";
import { createMemoryStore } from "../services/mockData.js";
import { mockData } from "./fixtures.js";
import { maxPhotoPixels } from "../services/listingPhotos.js";
import { startTestServer } from "./helpers/server.js";

// Optional listing photos (#290): upload, replace, remove, ownership and safe handling.
const placeholder = "/listing-images/placeholder.png";
const photoUrl = /^\/uploads\/listings\/[0-9a-f]{32}\.webp$/;

const jpeg = (width = 800, height = 600) => sharp({
  create: { width, height, channels: 3, background: { r: 200, g: 40, b: 40 } },
}).jpeg().withExif({ IFD0: { ImageDescription: "Private dorm room, Room 412" } }).toBuffer();

describe("Optional listing photos (#290)", () => {
  let server;
  let app;
  let data;
  let uploads;
  let ownerToken;
  let otherToken;

  async function start(dir) {
    const payload = mockData();
    payload.listings.push({ ...payload.listings[0], id: 2, ownerId: "student-2" });
    const store = createMemoryStore(payload);
    data = await store.load();
    app = createApp({ store, uploadsDir: dir });
    ownerToken = await fixtureToken(app, "owner-1");
    otherToken = await fixtureToken(app, "student-2");
    server = await startTestServer(app);
  }

  beforeEach(async () => {
    uploads = mkdtempSync(join(tmpdir(), "dormshare-photos-"));
    await start(uploads);
  });
  afterEach(async () => {
    await server?.close();
    rmSync(uploads, { recursive: true, force: true });
  });

  const files = () => (existsSync(join(uploads, "listings")) ? readdirSync(join(uploads, "listings")) : []);

  async function send(method, path, token, bytes, { type = "image/jpeg", name = "photo.jpg", signal } = {}) {
    const form = new FormData();
    if (bytes) form.set("photo", new Blob([bytes], { type }), name);
    return fetch(`${server.baseUrl}/api/listings${path}`, {
      method, signal, headers: token ? { authorization: `Bearer ${token}` } : {}, body: method === "PUT" ? form : undefined,
    });
  }

  it("creates listings without a photo, using the shared placeholder and no random image", async () => {
    const response = await fetch(`${server.baseUrl}/api/listings`, {
      method: "POST",
      headers: { authorization: `Bearer ${ownerToken}`, "content-type": "application/json" },
      body: JSON.stringify({ title: "Lamp", category: "Appliances", description: "Desk lamp.", price: 1, rentalTerms: "Return clean." }),
    });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).image, placeholder);
  });

  it("stores a photo, serves it as WebP, resizes it and removes embedded metadata", async () => {
    const original = await jpeg(3000, 2000);
    assert.ok((await sharp(original).metadata()).exif, "the test image really carries EXIF data");
    const response = await send("PUT", "/1/photo", ownerToken, original);
    assert.equal(response.status, 200);
    const listing = await response.json();
    assert.match(listing.image, photoUrl);
    assert.equal(data.listings[0].image, listing.image);
    const served = await fetch(`${server.baseUrl}${listing.image}`);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get("content-type"), "image/webp");
    assert.equal(served.headers.get("x-content-type-options"), "nosniff");
    const metadata = await sharp(Buffer.from(await served.arrayBuffer())).metadata();
    assert.equal(metadata.format, "webp");
    assert.equal(metadata.exif, undefined);
    assert.ok(Math.max(metadata.width, metadata.height) <= 1600);
  });

  it("replaces a photo and deletes the old file", async () => {
    const first = (await (await send("PUT", "/1/photo", ownerToken, await jpeg())).json()).image;
    const second = (await (await send("PUT", "/1/photo", ownerToken, await jpeg(640, 480))).json()).image;
    assert.notEqual(first, second);
    assert.equal(files().length, 1);
    assert.equal((await fetch(`${server.baseUrl}${first}`)).status, 404);
    assert.equal((await fetch(`${server.baseUrl}${second}`)).status, 200);
  });

  it("rejects an image over the decoded pixel cap without allocating a large image", async () => {
    // Change only a tiny JPEG's SOF dimensions. Metadata is read before decoding.
    const image = Buffer.from(await jpeg(10, 10));
    const frame = image.indexOf(Buffer.from([0xff, 0xc0]));
    assert.ok(frame > 0);
    image.writeUInt16BE(4000, frame + 5);
    image.writeUInt16BE(6001, frame + 7);
    assert.ok(4000 * 6001 > maxPhotoPixels);
    const metadata = await sharp(image, { limitInputPixels: 40_000_000 }).metadata();
    assert.equal(metadata.width, 6001);
    assert.equal(metadata.height, 4000);
    const before = data.listings[0].image;
    const response = await send("PUT", "/1/photo", ownerToken, image);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      error: "That file is not a readable image. Choose a JPEG, PNG or WebP photo.",
    });
    assert.equal(data.listings[0].image, before);
    assert.deepEqual(files(), []);
  });

  it("holds upload capacity through a client disconnect and releases it after completion", async () => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    let started = 0;
    let ready;
    const bothStarted = new Promise((resolve) => { ready = resolve; });
    app.locals.listingPhotos.save = async () => {
      started += 1;
      if (started === 2) ready();
      await held;
      return "/uploads/listings/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.webp";
    };
    const bytes = await jpeg(10, 10);
    const controller = new AbortController();
    const first = send("PUT", "/1/photo", ownerToken, bytes, { signal: controller.signal }).catch((error) => error);
    const second = send("PUT", "/1/photo", ownerToken, bytes);
    try {
      await bothStarted;
      controller.abort();
      assert.equal((await first).name, "AbortError");
      // An empty body would be 400 if Multer and the handler were reached.
      const rejected = await send("PUT", "/1/photo", ownerToken, null);
      assert.equal(rejected.status, 429);
      assert.equal(rejected.headers.get("retry-after"), "1");
      assert.equal(started, 2);
    } finally {
      release();
      assert.equal((await second).status, 200);
    }
    assert.equal((await send("PUT", "/1/photo", ownerToken, bytes)).status, 200);
  });

  it("removes a photo, restores the placeholder and deletes the file", async () => {
    const url = (await (await send("PUT", "/1/photo", ownerToken, await jpeg())).json()).image;
    const response = await send("DELETE", "/1/photo", ownerToken);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).image, placeholder);
    assert.deepEqual(files(), []);
    assert.equal((await fetch(`${server.baseUrl}${url}`)).status, 404);
    // Removing again, or removing a listing that never had a photo, is harmless.
    assert.equal((await send("DELETE", "/1/photo", ownerToken)).status, 200);
  });

  it("requires sign-in and ownership, and writes nothing for anyone else", async () => {
    const bytes = await jpeg();
    assert.equal((await send("PUT", "/1/photo", null, bytes)).status, 401);
    assert.equal((await send("PUT", "/1/photo", otherToken, bytes)).status, 403);
    assert.equal((await send("DELETE", "/1/photo", otherToken)).status, 403);
    assert.equal((await send("PUT", "/999/photo", ownerToken, bytes)).status, 404);
    assert.equal(data.listings[1].image, undefined, "the other owner's listing was not touched");
    assert.deepEqual(files(), []);
  });

  it("rejects bad files with clear errors and leaves the listing and storage untouched", async () => {
    const before = data.listings[0].image;
    const cases = [
      ["a GIF", 415, await sharp({ create: { width: 10, height: 10, channels: 3, background: "#fff" } }).gif().toBuffer(), "image/gif", "photo.gif"],
      ["an SVG", 415, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'), "image/svg+xml", "photo.svg"],
      ["text named .jpg", 400, Buffer.from("not an image at all"), "image/jpeg", "photo.jpg"],
      ["a corrupt JPEG", 400, (await jpeg()).subarray(0, 40), "image/jpeg", "photo.jpg"],
      ["a file over 5 MB", 413, Buffer.alloc(5 * 1024 * 1024 + 1), "image/jpeg", "photo.jpg"],
    ];
    for (const [name, status, bytes, type, fileName] of cases) {
      const response = await send("PUT", "/1/photo", ownerToken, bytes, { type, name: fileName });
      assert.equal(response.status, status, name);
      assert.ok((await response.json()).error, name);
    }
    assert.equal((await send("PUT", "/1/photo", ownerToken, null)).status, 400);
    assert.equal(data.listings[0].image, before);
    assert.deepEqual(files(), []);
  });

  it("keeps serving a stored photo after the application restarts", async () => {
    const url = (await (await send("PUT", "/1/photo", ownerToken, await jpeg())).json()).image;
    await server.close();
    await start(uploads);
    assert.equal((await fetch(`${server.baseUrl}${url}`)).status, 200);
  });

  it("never serves files outside the photo folder", async () => {
    await send("PUT", "/1/photo", ownerToken, await jpeg());
    for (const path of ["/uploads/listings/../../package.json", "/uploads/listings/..%2f..%2fpackage.json", "/uploads/listings/%2e%2e/%2e%2e/package.json"]) {
      const response = await fetch(`${server.baseUrl}${path}`);
      assert.notEqual(response.status, 200, path);
    }
  });
});
