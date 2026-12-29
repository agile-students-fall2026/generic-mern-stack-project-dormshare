import { randomBytes } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { HttpError } from "../errors.js";
import { createCloudinaryPhotoStore } from "./cloudinaryPhotos.js";

// Uploaded listing photos (#290). Runtime uploads live in a configured directory outside
// Git and outside the Docker image (a host folder mounted into the container on the
// Droplet), so they survive restarts, redeployments and rollbacks.
export const maxPhotoBytes = 5 * 1024 * 1024;
// Keep common 12 MP and 24 MP phone photos useful while bounding decoded input
// on the 512 MB service. Upload admission allows at most two active photos.
export const maxPhotoPixels = 24_000_000;
export const placeholderImage = "/listing-images/placeholder.png";
export const photoUrlPrefix = "/uploads/listings/";

const allowedFormats = new Set(["jpeg", "png", "webp"]);
const ownFile = /^[0-9a-f]{32}\.webp$/;
export const isUploadedPhotoUrl = (value) => typeof value === "string" && value.startsWith(photoUrlPrefix) && ownFile.test(value.slice(photoUrlPrefix.length));
const maxSide = 1600;

export function createListingPhotos({ directory, cloudinary, fetchImpl }) {
  const folder = join(directory, "listings");
  const remote = cloudinary ? createCloudinaryPhotoStore(cloudinary, fetchImpl) : null;

  // Reads the actual image content, never the file name or the claimed MIME type, then
  // re-encodes it. Re-encoding drops EXIF/GPS and any other embedded metadata, and
  // guarantees that only a plain WebP image is ever served back.
  async function process(buffer) {
    let format;
    try {
      ({ format } = await sharp(buffer, { limitInputPixels: maxPhotoPixels }).metadata());
    } catch {
      throw new HttpError(400, "That file is not a readable image. Choose a JPEG, PNG or WebP photo.");
    }
    if (!allowedFormats.has(format)) {
      throw new HttpError(415, "Photos must be JPEG, PNG or WebP images.");
    }
    try {
      return await sharp(buffer, { limitInputPixels: maxPhotoPixels })
        .rotate()
        .resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer();
    } catch {
      throw new HttpError(400, "That image could not be processed. Try a different photo.");
    }
  }

  return {
    folder,
    // Keep the existing /uploads paths in listings, drafts and message references.
    // Only the storage backend changes. Cloudinary serves the bytes after a safe redirect.
    ...(remote ? { publicUrl(url) {
      return isUploadedPhotoUrl(url) ? remote.publicUrl(url.slice(photoUrlPrefix.length)) : null;
    } } : {}),

    // Stores a new photo and returns its public URL path.
    async save(buffer) {
      const image = await process(buffer);
      const name = `${randomBytes(16).toString("hex")}.webp`;
      if (remote) await remote.save(image, name);
      else {
        await mkdir(folder, { recursive: true });
        await writeFile(join(folder, name), image, { flag: "wx", mode: 0o644 });
      }
      return `${photoUrlPrefix}${name}`;
    },

    // Removes a stored photo. It only ever deletes files it created itself: the URL must
    // match the exact generated name pattern, so a crafted value cannot reach other paths.
    async remove(url) {
      if (typeof url !== "string" || !url.startsWith(photoUrlPrefix)) return;
      const name = url.slice(photoUrlPrefix.length);
      if (!ownFile.test(name)) return;
      if (remote) return remote.remove(name);
      await unlink(join(folder, name)).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
    },
  };
}
