import { HttpError } from "../errors.js";

const unavailable = () => new HttpError(503, "Photo storage is temporarily unavailable. Try again later.");
const namespace = "dormshare/listings/";

// Only the backend receives these settings. No upload preset or browser-side secret is needed.
export function listingPhotoConfiguration(env) {
  const provider = env.PHOTO_STORAGE || "local";
  if (provider === "local" && env.RENDER !== "true") return {};
  if (provider === "local") throw new Error("Set PHOTO_STORAGE=cloudinary on Render so photos survive service restarts.");
  if (provider !== "cloudinary") throw new Error("PHOTO_STORAGE must be local or cloudinary.");
  const cloudinary = {
    cloudName: env.CLOUDINARY_CLOUD_NAME,
    apiKey: env.CLOUDINARY_API_KEY,
    apiSecret: env.CLOUDINARY_API_SECRET,
  };
  if (!/^[a-zA-Z0-9_-]+$/.test(cloudinary.cloudName ?? "") ||
      ![cloudinary.apiKey, cloudinary.apiSecret].every((value) => typeof value === "string" && value.trim() && value === value.trim())) {
    throw new Error("Configure CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET for photo storage.");
  }
  return { cloudinary };
}

export function createCloudinaryPhotoStore({ cloudName, apiKey, apiSecret }, fetchImpl = globalThis.fetch) {
  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/`;
  const authorization = `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString("base64")}`;
  const publicId = (name) => `${namespace}${name.slice(0, -5)}`;

  async function request(action, body) {
    try {
      const response = await fetchImpl(`${endpoint}${action}`, {
        method: "POST", headers: { authorization }, body,
        // Deletion follows a committed listing write. Finish or fail cleanup well
        // before the browser's 15-second DELETE timeout.
        signal: AbortSignal.timeout(action === "destroy" ? 5000 : 20000), redirect: "error",
      });
      if (!response.ok) throw unavailable();
      return await response.json();
    } catch {
      // Provider errors can contain credentials or private account details.
      throw unavailable();
    }
  }

  return {
    publicUrl(name) {
      return `https://res.cloudinary.com/${encodeURIComponent(cloudName)}/image/upload/f_webp/${publicId(name)}.webp`;
    },
    async save(image, name) {
      const body = new FormData();
      body.set("file", new Blob([image], { type: "image/webp" }), name);
      body.set("public_id", publicId(name));
      body.set("overwrite", "false");
      const result = await request("upload", body);
      if (result.public_id !== publicId(name) || result.format !== "webp") throw unavailable();
    },
    async remove(name) {
      const result = await request("destroy", new URLSearchParams({ public_id: publicId(name), invalidate: "true" }));
      if (!["ok", "not found"].includes(result.result)) throw unavailable();
    },
  };
}
