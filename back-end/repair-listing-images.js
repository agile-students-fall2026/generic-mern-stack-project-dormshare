// Replaces legacy random picsum.photos listing images with the placeholder (#290).
// Dry run by default; pass --apply to write. Only picsum URLs are touched.
import { fileURLToPath } from "node:url";
import { loadEnvironment } from "./config.js";
import { connectDatabase } from "./database/connection.js";
import { createModels } from "./models/index.js";
import { placeholderImage } from "./services/listingPhotos.js";

const apply = process.argv.includes("--apply");
const legacy = { image: { $regex: "^https?://picsum\\.photos/" } };

loadEnvironment({ directory: fileURLToPath(new URL(".", import.meta.url)) });
let connection;
try {
  connection = await connectDatabase({ uri: process.env.MONGODB_URI });
  const { Listing } = createModels(connection);
  const count = await Listing.countDocuments(legacy);
  if (apply) {
    const result = await Listing.updateMany(legacy, { $set: { image: placeholderImage } });
    console.log(`Replaced ${result.modifiedCount} picsum image(s) with the placeholder.`);
  } else {
    console.log(`${count} listing(s) use a picsum image. Dry run: nothing changed. Re-run with --apply to replace them.`);
  }
} catch {
  console.error("Could not repair listing images. Set MONGODB_URI to an Atlas URI with a database name and check Atlas network access.");
  process.exitCode = 1;
} finally {
  await connection?.close();
}
