import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "mocha";
import { expect } from "chai";
import { createTestApp } from "./helpers/app.js";
import { referencePhotoRedirects } from "../../shared/referencePhotoRedirects.mjs";
import { startTestServer } from "./helpers/server.js";

// Express serves the built Vite frontend and listing images in production (#263).
// A small fake dist/ folder stands in for `npm run build`; listing images use the
// committed front-end/public/listing-images folder.
describe("Serving the built frontend (#263)", () => {
  const shell = "<!doctype html><div id=\"root\"></div>";
  let folder;
  let server;
  const get = (path, accept = "text/html") => fetch(`${server.baseUrl}${path}`, { headers: { accept } });

  before(async () => {
    folder = await mkdtemp(join(tmpdir(), "dormshare-dist-"));
    const dist = join(folder, "dist");
    await mkdir(join(dist, "assets"), { recursive: true });
    await writeFile(join(dist, "index.html"), shell);
    await writeFile(join(dist, "favicon.svg"), "<svg/>");
    await writeFile(join(dist, "assets", "index-abc123.js"), "console.log('app')");
    server = await startTestServer(createTestApp({ frontendFolder: dist }));
  });

  after(async () => {
    await server?.close();
    await rm(folder, { recursive: true, force: true });
  });

  it("serves the app shell at / without letting browsers keep a stale copy", async () => {
    const response = await get("/");
    expect(response.status).to.equal(200);
    expect(await response.text()).to.equal(shell);
    expect(response.headers.get("cache-control")).to.equal("no-cache");
    expect(response.headers.get("x-content-type-options")).to.equal("nosniff");
    expect(response.headers.get("x-frame-options")).to.equal("DENY");
    expect(response.headers.get("referrer-policy")).to.equal("strict-origin-when-cross-origin");
    expect(response.headers.get("x-powered-by")).to.equal(null);
  });

  // Query strings may contain dots (tokens, emails); only the path decides "is this a file".
  for (const path of ["/inbox", "/listings/1", "/bookings/3/cancel", "/inbox?conversation=2", "/reset-password?token=a.b.c"]) {
    it(`serves the app shell for the deep link ${path}`, async () => {
      const response = await get(path);
      expect(response.status).to.equal(200);
      expect(response.headers.get("content-type")).to.contain("text/html");
      expect(response.headers.get("cache-control")).to.equal("no-cache");
      expect(await response.text()).to.equal(shell);
    });
  }

  it("lets browsers cache hashed build assets for a year", async () => {
    const response = await get("/assets/index-abc123.js", "*/*");
    expect(response.status).to.equal(200);
    expect(response.headers.get("cache-control")).to.equal("public, max-age=31536000, immutable");
  });

  it("revalidates unhashed files such as the favicon", async () => {
    const response = await get("/favicon.svg", "*/*");
    expect(response.status).to.equal(200);
    expect(response.headers.get("cache-control")).to.equal("no-cache");
  });

  it("returns 404 for a missing asset instead of the app shell", async () => {
    for (const path of ["/assets/missing.js", "/missing.css"]) {
      const response = await get(path);
      expect(response.status, path).to.equal(404);
      expect(await response.text(), path).not.to.equal(shell);
    }
  });

  it("returns JSON 404 for unknown API routes, never the app shell", async () => {
    const response = await get("/api/not-a-route");
    expect(response.status).to.equal(404);
    expect(response.headers.get("content-type")).to.contain("application/json");
    expect(await response.json()).to.deep.equal({ error: "API route not found." });
  });

  it("answers HEAD for a deep link like GET, without a body", async () => {
    const response = await fetch(`${server.baseUrl}/inbox`, { method: "HEAD", headers: { accept: "text/html" } });
    expect(response.status).to.equal(200);
    expect(response.headers.get("cache-control")).to.equal("no-cache");
    expect(await response.text()).to.equal("");
  });

  it("does not answer non-HTML requests for unknown paths with the app shell", async () => {
    const response = await get("/inbox", "application/json");
    expect(response.status).to.equal(404);
  });

  it("serves listing images and returns 404 for a missing one", async () => {
    const image = await get("/listing-images/placeholder.png", "image/*");
    expect(image.status).to.equal(200);
    const missing = await get("/listing-images/missing.png", "text/html");
    expect(missing.status).to.equal(404);
    expect(await missing.text()).not.to.equal(shell);
  });

  it("redirects only exact legacy reference paths to local licensed replacements", async () => {
    expect(Object.keys(referencePhotoRedirects)).to.have.length(4);
    for (const [legacy, target] of Object.entries(referencePhotoRedirects)) {
      for (const method of ["GET", "HEAD"]) {
        const response = await fetch(`${server.baseUrl}${legacy}?url=https://unsafe.example/track`, { method, redirect: "manual" });
        expect(response.status).to.equal(302);
        expect(response.headers.get("location")).to.equal(target);
        expect(response.headers.get("cache-control")).to.equal("no-cache");
      }
      const image = await get(target, "image/*");
      expect(image.status).to.equal(200);
      expect(image.headers.get("content-type")).to.include("image/webp");
      expect((await image.arrayBuffer()).byteLength).to.be.greaterThan(0);
    }
  });

  it("does not redirect uploads, placeholders, unknown paths or look-alike paths", async () => {
    const legacy = Object.keys(referencePhotoRedirects)[0];
    for (const path of ["/listing-images/missing.webp?url=https://unsafe.example/", "/uploads/listings/missing.webp", `${legacy}.webp`, legacy.toUpperCase(), legacy.replace("reference", "%72eference"), `/listing-images/?url=${encodeURIComponent(legacy)}`]) {
      const response = await fetch(`${server.baseUrl}${path}`, { redirect: "manual" });
      expect(response.status, path).to.equal(404);
      expect(response.headers.get("location"), path).to.equal(null);
    }
    const placeholder = await fetch(`${server.baseUrl}/listing-images/placeholder.png?url=https://unsafe.example/`, { redirect: "manual" });
    expect(placeholder.status).to.equal(200);
    expect(placeholder.headers.get("location")).to.equal(null);
    const post = await fetch(`${server.baseUrl}${legacy}`, { method: "POST", redirect: "manual" });
    expect(post.status).to.equal(404);
    expect(post.headers.get("location")).to.equal(null);
  });

});
