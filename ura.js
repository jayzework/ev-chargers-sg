// URA car park rates (Car_Park_Details) — fetched server-side with a daily token.
import { svy21ToWgs84 } from "./svy21.js";

const BASE = "https://eservice.ura.gov.sg/uraDataService";
const RATES_CACHE_MS = 6 * 60 * 60 * 1000; // rates change rarely
// URA's API rejects requests without a User-Agent.
const UA = { "User-Agent": "ev-chargers-sg/1.0" };

let token = { value: null, day: null };
let rates = { at: 0, carparks: null };

const sgDay = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });

async function getToken(key) {
  if (token.value && token.day === sgDay()) return token.value;
  const res = await fetch(`${BASE}/insertNewToken/v1`, { headers: { AccessKey: key, ...UA } });
  const body = await res.json().catch(() => ({}));
  if (body.Status !== "Success" || !body.Result) throw new Error(`URA token request failed: ${body.Message || res.status}`);
  token = { value: body.Result, day: sgDay() };
  return token.value;
}

// "$0.60" + "30 mins" → { rate: 0.6, mins: 30 }; missing → null
function parseRate(rate, mins) {
  if (rate == null || mins == null) return null;
  const r = parseFloat(String(rate).replace(/[^0-9.]/g, ""));
  const m = parseInt(mins, 10);
  if (!Number.isFinite(r) || !Number.isFinite(m)) return null;
  return { rate: r, mins: m };
}

// Rows of ≥ 4 hours (e.g. "$5.00 / 510 mins" overnight) are caps on the same time band, not a separate rate.
const isCap = (r) => r && r.mins >= 240;

function buildCarparks(rows) {
  const byCode = new Map();
  for (const row of rows) {
    if (row.vehCat !== "Car") continue;
    let cp = byCode.get(row.ppCode);
    if (!cp) {
      cp = {
        code: row.ppCode,
        name: String(row.ppName || "").replace(/\s+/g, " ").trim(),
        system: row.parkingSystem === "B" ? "Electronic" : row.parkingSystem === "C" ? "Coupon" : row.parkingSystem,
        capacity: row.parkCapacity ?? null,
        points: [],
        bands: new Map(),
      };
      byCode.set(row.ppCode, cp);
    }
    for (const g of row.geometries || []) {
      // URA gives "x,y" = Easting,Northing in SVY21.
      const [E, N] = String(g.coordinates).split(",").map(Number);
      if (Number.isFinite(E) && Number.isFinite(N)) cp.points.push(svy21ToWgs84(N, E));
    }
    const key = `${row.startTime}|${row.endTime}`;
    const band = cp.bands.get(key) || { start: row.startTime, end: row.endTime, weekday: null, saturday: null, sunday: null };
    for (const [day, rate, mins] of [
      ["weekday", row.weekdayRate, row.weekdayMin],
      ["saturday", row.satdayRate, row.satdayMin],
      ["sunday", row.sunPHRate, row.sunPHMin],
    ]) {
      const r = parseRate(rate, mins);
      if (!r) continue;
      const cur = band[day] || {};
      if (isCap(r)) cur.cap = r.rate;
      else Object.assign(cur, r);
      band[day] = cur;
    }
    cp.bands.set(key, band);
  }
  return [...byCode.values()]
    .filter((cp) => cp.points.length)
    .map((cp) => ({ ...cp, bands: [...cp.bands.values()] }));
}

export async function getCarparks(key) {
  if (rates.carparks && Date.now() - rates.at < RATES_CACHE_MS) return rates.carparks;
  const t = await getToken(key);
  const res = await fetch(`${BASE}/invokeUraDS/v1?service=Car_Park_Details`, { headers: { AccessKey: key, Token: t, ...UA } });
  const body = await res.json().catch(() => ({}));
  if (body.Status !== "Success" || !Array.isArray(body.Result)) {
    token.value = null; // token may have expired early; get a new one next time
    throw new Error(`URA Car_Park_Details failed: ${body.Message || res.status}`);
  }
  rates = { at: Date.now(), carparks: buildCarparks(body.Result) };
  return rates.carparks;
}
