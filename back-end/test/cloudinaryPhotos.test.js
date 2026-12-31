import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "mocha";
import sharp from "sharp";
import { createListingPhotos, placeholderImage } from "../services/listingPhotos.js";
import { listingPhotoConfiguration } from "../services/cloudinaryPhotos.js";
import { createTestApp, fixtureToken } from "./helpers/app.js";
import { startTestServer } from "./helpers/server.js";
import { mockData } from "./fixtures.js";

const cloudinary = { cloudName: "fixture-cloud", apiKey: "fixture-api-key", apiSecret: "fixture-api-secret" };
const png = () => sharp({ create: { width: 2000, height: 1000, channels: 3, background: "red" } })
  .png().withExif({ IFD0: { ImageDescription: "private GPS fixture" } }).toBuffer();

describe("Persistent cloud listing photos", () => {
  let directory, server, photos, data, requests, assets, failAction, malformed, slowCleanup;
  let ownerToken, otherToken;
  async function providerFetch(url, options) {
    requests.push({ url, options });
    assert.ok(url.startsWith("https://api.cloudinary.com/v1_1/fixture-cloud/image/"));
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.authorization, `Basic ${Buffer.from("fixture-api-key:fixture-api-secret").toString("base64")}`);
    assert.ok(options.signal instanceof AbortSignal);
    const action = url.split("/").at(-1);
    if (action === "destroy" && slowCleanup) {
      return new Promise((_resolve, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true }));
    }
    if (failAction === action) return Response.json({ error: { message: "fixture-api-secret" } }, { status: 500 });
    const id = options.body.get("public_id");
    if (action === "upload") {
      assert.equal(options.body.get("overwrite"), "false");
      assets.set(id, Buffer.from(await options.body.get("file").arrayBuffer()));
      return Response.json({ public_id: malformed ? "other-namespace/image" : id, format: "webp" });
    }
    assert.equal(action, "destroy");
    assert.equal(options.body.get("invalidate"), "true");
    return Response.json({ result: assets.delete(id) ? "ok" : "not found" });
  }
  async function start() {
    const app = createTestApp({ store: { load: async () => data }, uploadsDir: directory,
      photoStorage: { cloudinary, fetchImpl: providerFetch } });
    photos = app.locals.listingPhotos;
    server = await startTestServer(app);
    ownerToken = await fixtureToken(app, "owner-1");
    otherToken = await fixtureToken(app, "student-2");
  }
  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), "dormshare-cloud-photos-"));
    requests = []; assets = new Map(); failAction = null; malformed = false; slowCleanup = false;
    data = mockData();
    await start();
  });
  afterEach(async () => { await server?.close(); rmSync(directory, { recursive: true, force: true }); });
  async function upload(token = ownerToken, bytes) {
    const form = new FormData();
    form.set("photo", new Blob([bytes ?? await png()], { type: "image/png" }), "photo.png");
    return fetch(`${server.baseUrl}/api/listings/1/photo`, { method: "PUT", body: form,
      headers: token ? { authorization: `Bearer ${token}` } : {} });
  }
  const remove = () => fetch(`${server.baseUrl}/api/listings/1/photo`, { method: "DELETE", headers: { authorization: `Bearer ${ownerToken}` } });
  const imageId = (url) => `dormshare/listings/${url.split("/").at(-1).slice(0, -5)}`;

  it("stores only resized, metadata-free WebP in Cloudinary and preserves the existing app URL", async () => {
    const response = await upload();
    assert.equal(response.status, 200);
    const { image } = await response.json();
    assert.match(image, /^\/uploads\/listings\/[a-f0-9]{32}\.webp$/);
    assert.equal(data.listings[0].image, image);
    const metadata = await sharp(assets.get(imageId(image))).metadata();
    assert.equal(metadata.format, "webp"); assert.equal(metadata.exif, undefined);
    assert.equal(metadata.width, 1600);
    assert.equal(existsSync(join(directory, "listings")), false);
    const redirect = await fetch(`${server.baseUrl}${image}`, { redirect: "manual" });
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get("location"), `https://res.cloudinary.com/fixture-cloud/image/upload/f_webp/${imageId(image)}.webp`);
    assert.equal(redirect.headers.get("cache-control"), "no-cache");
  });

  it("keeps the photo available across application restart without a local upload directory", async () => {
    const { image } = await (await upload()).json();
    await server.close(); await start();
    assert.equal((await fetch(`${server.baseUrl}${image}`, { redirect: "manual" })).status, 302);
    assert.equal(assets.has(imageId(image)), true);
    assert.equal(existsSync(join(directory, "listings")), false);
  });

  it("replaces and removes remote photos while restoring the shared placeholder", async () => {
    const first = (await (await upload()).json()).image;
    const second = (await (await upload()).json()).image;
    assert.notEqual(first, second); assert.equal(assets.has(imageId(first)), false);
    assert.equal(assets.has(imageId(second)), true);
    const response = await remove();
    assert.equal(response.status, 200); assert.equal((await response.json()).image, placeholderImage);
    assert.equal(assets.size, 0); assert.equal((await remove()).status, 200);
  });

  it("rejects unauthorized, invalid and oversized uploads before contacting the provider", async () => {
    assert.equal((await upload(null)).status, 401);
    assert.equal((await upload(otherToken)).status, 403);
    assert.equal((await upload(ownerToken, Buffer.from("not a photo"))).status, 400);
    assert.equal((await upload(ownerToken, Buffer.alloc(5 * 1024 * 1024 + 1))).status, 413);
    assert.equal(requests.length, 0);
  });

  it("hides provider failures and leaves the previous listing photo intact", async () => {
    const before = data.listings[0].image;
    failAction = "upload";
    const response = await upload();
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "Photo storage is temporarily unavailable. Try again later." });
    assert.equal(data.listings[0].image, before);
  });

  it("rejects malformed provider success instead of saving an unrelated image", async () => {
    malformed = true;
    const before = data.listings[0].image;
    assert.equal((await upload()).status, 503);
    assert.equal(data.listings[0].image, before);
  });

  it("never deletes external images or accepts arbitrary redirect paths", async () => {
    for (const path of ["https://example.test/photo.webp", "/uploads/listings/../x.webp", "/uploads/listings/abc.webp", "/uploads/elsewhere/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.webp"]) {
      await photos.remove(path); assert.equal(photos.publicUrl(path), null);
    }
    assert.equal(requests.length, 0);
    assert.equal((await fetch(`${server.baseUrl}/uploads/listings/not-a-generated-name.webp`, { redirect: "manual" })).status, 404);
  });

  it("reports a successful listing save even when deleting the old remote file fails", async () => {
    await upload(); failAction = "destroy";
    const original = console.warn; const warnings = [];
    console.warn = (value) => warnings.push(value);
    try {
      const response = await remove();
      assert.equal(response.status, 200); assert.equal((await response.json()).image, placeholderImage);
      assert.deepEqual(warnings, ["Listing photo cleanup could not complete."]);
    } finally { console.warn = original; }
  });
  it("finishes photo removal before the browser deadline when provider cleanup stalls", async function () {
    this.timeout(10000);
    await upload(); slowCleanup = true;
    const original = console.warn;
    console.warn = () => {};
    try {
      const started = Date.now();
      const response = await fetch(`${server.baseUrl}/api/listings/1/photo`, { method: "DELETE",
        headers: { authorization: `Bearer ${ownerToken}` }, signal: AbortSignal.timeout(8000) });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).image, placeholderImage);
      assert.ok(Date.now() - started < 8000);
    } finally { console.warn = original; }
  });
});

describe("Cloud photo configuration", () => {
  it("defaults to local storage and validates complete cloud settings without network access", () => {
    assert.deepEqual(listingPhotoConfiguration({}), {});
    assert.deepEqual(listingPhotoConfiguration({ PHOTO_STORAGE: "cloudinary", CLOUDINARY_CLOUD_NAME: cloudinary.cloudName,
      CLOUDINARY_API_KEY: cloudinary.apiKey, CLOUDINARY_API_SECRET: cloudinary.apiSecret }), { cloudinary });
  });
  it("rejects incomplete configuration and local disk on Render without echoing secrets", () => {
    for (const env of [{ PHOTO_STORAGE: "unknown" }, { RENDER: "true" }, { PHOTO_STORAGE: "cloudinary", CLOUDINARY_API_SECRET: "private-sentinel" }]) {
      assert.throws(() => listingPhotoConfiguration(env), (error) => !error.message.includes("private-sentinel"));
    }
  });
  it("retains local storage behavior for development", async () => {
    const directory = mkdtempSync(join(tmpdir(), "dormshare-local-photo-"));
    try {
      const photos = createListingPhotos({ directory });
      assert.equal(photos.publicUrl, undefined);
      const url = await photos.save(await png());
      assert.equal(existsSync(join(directory, "listings", url.split("/").at(-1))), true);
      await photos.remove(url);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
});
