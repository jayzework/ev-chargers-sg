// EV Chargers SG — local development server.
// Serves public/ and builds data/chargers.json on request (cached 5 min), so the page works the
// same locally as on GitHub Pages. The API keys stay here; the browser never sees them.
// No dependencies: needs Node 18+ (built-in fetch).

import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildChargerData } from "./chargers.js";
import { loadEnv } from "./env.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadEnv(path.join(__dirname, ".env"));

const PORT = Number(process.env.PORT || 3000);
const MOCK = process.env.MOCK === "1";
const CACHE_MS = 5 * 60 * 1000; // LTA refreshes the batch file every ~5 min

let cache = { at: 0, data: null };

async function getChargers() {
  if (cache.data && Date.now() - cache.at < CACHE_MS) return cache.data;
  const data = await buildChargerData({ ltaKey: process.env.LTA_ACCOUNT_KEY, uraKey: process.env.URA_ACCESS_KEY, mock: MOCK });
  data.parking.errors.forEach((e) => console.error("[parking]", e));
  cache = { at: Date.now(), data };
  return data;
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json" };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  // Same path the static site uses; /api/chargers kept as an alias.
  if (url.pathname === "/data/chargers.json" || url.pathname === "/api/chargers") {
    try {
      const data = await getChargers();
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(data));
    } catch (err) {
      console.error("[api]", err.message);
      res.writeHead(err.status && err.status < 600 ? err.status : 500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const file = path.normalize(path.join(__dirname, "public", rel));
  if (!file.startsWith(path.join(__dirname, "public"))) {
    res.writeHead(403).end();
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end("Not found");
  }
});

server.listen(PORT, () => {
  console.log(`EV Chargers SG running at http://localhost:${PORT}${MOCK ? "  (MOCK data)" : ""}`);
});
