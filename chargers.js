// Builds the data the page shows: LTA EV chargers + parking (HDB / URA / malls).
// Used by both the local server (server.js) and the GitHub Pages build (build.mjs).
// No dependencies: needs Node 18+ (built-in fetch).

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { attachParking } from "./parking.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = "https://datamall2.mytransport.sg/ltaodataservice";

export function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

async function fetchBatch(ltaKey) {
  if (!ltaKey) throw httpError(500, "LTA_ACCOUNT_KEY is not set");

  // Step 1: EVCBatch returns a short-lived link to the full dataset.
  const res = await fetch(`${BASE}/EVCBatch`, { headers: { AccountKey: ltaKey, accept: "application/json" } });
  if (res.status === 401 || res.status === 403) {
    throw httpError(res.status, `LTA DataMall rejected the AccountKey (HTTP ${res.status}). Check the key is correct and activated.`);
  }
  if (!res.ok) throw httpError(502, `EVCBatch request failed (HTTP ${res.status})`);
  const meta = await res.json();
  const link = meta?.value?.[0]?.Link;
  if (!link) throw httpError(502, "EVCBatch response did not include a download link");

  // Step 2: download the file behind the link.
  const file = await fetch(link);
  if (!file.ok) throw httpError(502, `Downloading batch file failed (HTTP ${file.status})`);
  return file.json();
}

// --- Normalisation -------------------------------------------------------
// LTA status codes: "1" available, "0" occupied, "100" not available / offline.
function statusLabel(s) {
  const v = String(s ?? "").trim().toLowerCase();
  if (v === "1" || v === "available") return "available";
  if (v === "0" || v === "occupied" || v === "charging") return "occupied";
  if (v === "") return "unknown";
  return "unavailable";
}

const pick = (o, ...keys) => {
  for (const k of keys) if (o?.[k] !== undefined && o[k] !== null && o[k] !== "") return o[k];
  return undefined;
};
const arr = (x) => (Array.isArray(x) ? x : x ? [x] : []);

// LTA doesn't say whether a charger is open to the public. Flag sites whose *name* looks like a
// private condo, so people can judge for themselves. This is a guess, not data:
//  • residential words (Residences, Condo, Court, Villa, Parc, Apartments, Heights, Estate) …
//  • … but not HDB blocks ("BLK …", or names starting with a block number), hotels, malls,
//    industrial estates, universities or public car parks, which use the same words.
const RESIDENTIAL = /\b(RESIDENCES?|CONDO(MINIUM)?|COURT|VILLAS?|PARC|APARTMENTS?|HEIGHTS|ESTATE)\b/;
const NOT_PRIVATE = new RegExp(
  "^(BLK|BLOCK)\\b|^\\d+[A-Z]?\\s|\\b(HOTEL|INN|SERVICED|SUITES|PARADOX|UNIVERSITY|HALL|SHOPPING|MALL|PLAZA|CENTRE|CENTER|" +
  "OFF STREET|OFF ST|MULTI STOREY|MSCP|CAR PARK|INDUSTRIAL|BUSINESS)\\b",
);
function possiblyPrivate(name) {
  const n = String(name || "").toUpperCase();
  return RESIDENTIAL.test(n) && !NOT_PRIVATE.test(n);
}

function normalise(raw) {
  const locations = arr(pick(raw, "evLocationsData", "value", "data", "locations") ?? raw);
  return locations
    .map((loc, i) => {
      const lat = Number(pick(loc, "latitude", "Latitude", "lat"));
      const lng = Number(pick(loc, "longtitude", "longitude", "Longitude", "lng"));
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

      const points = arr(pick(loc, "chargingPoints", "ChargingPoints")).map((cp) => {
        const cpStatus = pick(cp, "status", "Status");
        const plugs = arr(pick(cp, "plugTypes", "PlugTypes")).map((p) => {
          const evIds = arr(pick(p, "evIds", "EvIds"));
          const counts = { available: 0, occupied: 0, unavailable: 0, unknown: 0 };
          // A blank connector status falls back to its charge point's status.
          evIds.forEach((e) => counts[statusLabel(pick(e, "status", "Status") ?? cpStatus)]++);
          return {
            type: pick(p, "plugType", "PlugType") ?? "Unknown",
            power: pick(p, "powerRating", "PowerRating"),
            current: pick(p, "current", "Current"),
            price: pick(p, "price", "Price"),
            priceType: pick(p, "priceType", "PriceType"),
            connectors: evIds.length,
            counts,
          };
        });
        return {
          operator: pick(cp, "operator", "Operator"),
          hours: pick(cp, "operatingHours", "OperatingHours"),
          position: pick(cp, "position", "Position"),
          status: statusLabel(cpStatus),
          plugs,
        };
      });

      // Tally connectors across the site; fall back to charge-point status when no connector data.
      const totals = { available: 0, occupied: 0, unavailable: 0, unknown: 0, total: 0 };
      for (const cp of points) {
        const plugConnectors = cp.plugs.reduce((n, p) => n + p.connectors, 0);
        if (plugConnectors) {
          for (const p of cp.plugs) for (const k of Object.keys(p.counts)) totals[k] += p.counts[k];
        } else {
          totals[cp.status]++;
        }
      }
      totals.total = totals.available + totals.occupied + totals.unavailable + totals.unknown;

      const operators = [...new Set(points.map((p) => p.operator).filter(Boolean))];
      const plugTypes = [...new Set(points.flatMap((p) => p.plugs.map((x) => x.type)))];
      const maxPower = Math.max(0, ...points.flatMap((p) => p.plugs.map((x) => parseFloat(x.power) || 0)));

      const name = pick(loc, "name", "Name") ?? "EV charging location";
      return {
        id: String(pick(loc, "locationId", "LocationId", "id") ?? i),
        name,
        possiblyPrivate: possiblyPrivate(name),
        address: pick(loc, "address", "Address") ?? "",
        postalCode: pick(loc, "postalCode", "PostalCode") ?? "",
        lat,
        lng,
        operators,
        plugTypes,
        maxPower,
        totals,
        points,
      };
    })
    .filter(Boolean);
}

/**
 * Fetch and assemble everything the page needs.
 * Parking is a bonus: if a parking source is down the chargers are still returned,
 * with the failure listed in `parking.errors`.
 */
export async function buildChargerData({ ltaKey, uraKey, mock = false } = {}) {
  const raw = mock
    ? JSON.parse(await readFile(path.join(__dirname, "sample-data.json"), "utf8"))
    : await fetchBatch(ltaKey);
  const locations = normalise(raw);

  let parking = { enabled: false, stats: null, errors: [] };
  if (!mock) {
    try {
      parking = { enabled: true, ...(await attachParking(locations, { ltaKey, uraKey })) };
    } catch (err) {
      parking.errors = [err.message];
    }
  }
  // Internal matching key; the page doesn't use it.
  for (const l of locations) if (l.parking) delete l.parking.liveKey;

  return { updatedAt: new Date().toISOString(), mock, count: locations.length, parking, locations };
}
