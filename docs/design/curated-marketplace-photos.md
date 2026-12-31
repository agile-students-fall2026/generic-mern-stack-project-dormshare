# Curated marketplace reference photos

The owner requested new internet photos that fit each published item instead of recovering old uploads. Use real, item-specific photographs with accurate brand and item type. Avoid generated pictures, random stock imagery, watermarks and pictures of unrelated bundles.

The selected images live in `front-end/public/listing-images/` as optimized WebP files. Keep a source, author and license record for each. Do not publish private account data, demo video frames or recovery contact sheets.

A small frontend metadata file maps each exact reference image path to its source and credit. The marketplace card identifies these as reference photos. Listing details identify the reference photo, give its credit and link to its source and license when available. These are illustrative images, not evidence of the owner's exact item or condition. A later owner upload or photo removal gets a different image path and naturally loses this reference-photo label.

Use existing public image serving and message-reference paths. No database schema or API authorization change is needed. After the release assets are live, update only the image fields of the 11 published listings with compare-and-set writes. Preserve descriptions, prices, owners, booking dates and all other records. Save a private before/after manifest so updates can be audited or reversed. Never seed or reset production.

Verify image fit and credits independently, run relevant frontend and deployment checks, obtain independent PR review, merge after passing CI, then verify the deployed images and listing data. Use the approved free hosting setup.
