// Builds the static site for GitHub Pages into dist/:
//   dist/index.html            ← public/
//   dist/data/chargers.json    ← fresh LTA + parking data
//
// Run locally with keys in .env:   npm run build
// GitHub Actions runs it on a schedule with the keys as repository secrets.
// If LTA fails, the build fails, so the previously deployed site stays up unchanged.

import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildChargerData } from "./chargers.js";
import { loadEnv } from "./env.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnv(path.join(__dirname, ".env"));

const dist = path.join(__dirname, "dist");
await rm(dist, { recursive: true, force: true });
await cp(path.join(__dirname, "public"), dist, { recursive: true });
await mkdir(path.join(dist, "data"), { recursive: true });

const data = await buildChargerData({ ltaKey: process.env.LTA_ACCOUNT_KEY, uraKey: process.env.URA_ACCESS_KEY });
for (const e of data.parking.errors) console.warn("::warning::Parking source unavailable:", e);

const json = JSON.stringify(data);
// Belt and braces: never publish a file containing a key.
for (const k of [process.env.LTA_ACCOUNT_KEY, process.env.URA_ACCESS_KEY].filter(Boolean)) {
  if (json.includes(k)) throw new Error("Refusing to publish: an API key appeared in the output.");
}
await writeFile(path.join(dist, "data", "chargers.json"), json);
// Tell GitHub Pages not to run Jekyll over the output.
await writeFile(path.join(dist, ".nojekyll"), "");

console.log(`Built dist/ with ${data.count} locations, ${data.parking.stats ? Object.values(data.parking.stats).join("/") : "no"} parking stats, ${(json.length / 1024).toFixed(0)} KB data.`);
