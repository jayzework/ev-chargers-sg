// Parking near each EV charger:
//   • live free lots  — LTA DataMall CarParkAvailabilityv2 (HDB, URA and major mall/attraction car parks)
//   • HDB rates       — derived from data.gov.sg "HDB Carpark Information" + HDB's published rate rules
//   • URA rates       — URA Car_Park_Details (see ura.js)
import { svy21ToWgs84 } from "./svy21.js";
import { getCarparks as getUraCarparks } from "./ura.js";

const LTA_BASE = "https://datamall2.mytransport.sg/ltaodataservice";
const HDB_INFO_URL = "https://data.gov.sg/api/action/datastore_search?resource_id=d_23f946fa557947f93a8043bbef41dd09&limit=5000";

const LOTS_CACHE_MS = 60 * 1000; // LTA updates availability every minute
const HDB_CACHE_MS = 24 * 60 * 60 * 1000;

// How close a car park must be to count as "the" car park for a charger.
// URA is strict: many URA lots are street parking next to buildings with their own car parks.
const MAX_M = { URA: 10, HDB: 50, LTA: 50 };

// HDB central-area car parks charge more on Mon–Sat daytime (HDB published list).
const HDB_CENTRAL = new Set(["ACB", "BBB", "BRB1", "CY", "DUXM", "HLM", "KAB", "KAM", "KAS", "PRM", "SLS", "SR1", "SR2", "TPM", "UCS", "WCB"]);

// ---------------------------------------------------------------------------
// Live lots
let lots = { at: 0, byKey: new Map(), updatedAt: null };

export async function getLiveLots(ltaKey) {
  if (Date.now() - lots.at < LOTS_CACHE_MS) return lots;
  const rows = [];
  for (let skip = 0; skip < 10000; skip += 500) {
    const res = await fetch(`${LTA_BASE}/CarParkAvailabilityv2?$skip=${skip}`, { headers: { AccountKey: ltaKey, accept: "application/json" } });
    if (!res.ok) throw new Error(`CarParkAvailabilityv2 failed (HTTP ${res.status})`);
    const page = (await res.json()).value || [];
    rows.push(...page);
    if (page.length < 500) break;
  }
  const byKey = new Map();
  for (const r of rows) {
    if (r.LotType !== "C") continue; // cars only
    const [lat, lng] = String(r.Location || "").trim().split(/\s+/).map(Number);
    byKey.set(`${r.Agency}:${r.CarParkID}`, {
      agency: r.Agency,
      id: r.CarParkID,
      name: r.Development,
      available: r.AvailableLots,
      lat: Number.isFinite(lat) ? lat : null,
      lng: Number.isFinite(lng) ? lng : null,
    });
  }
  lots = { at: Date.now(), byKey, updatedAt: new Date().toISOString() };
  return lots;
}

// ---------------------------------------------------------------------------
// HDB car park info + rate rules
let hdb = { at: 0, list: null };

async function getHdbInfo() {
  if (hdb.list && Date.now() - hdb.at < HDB_CACHE_MS) return hdb.list;
  const res = await fetch(HDB_INFO_URL);
  const body = await res.json().catch(() => ({}));
  if (!body.success) throw new Error(`HDB car park info failed (HTTP ${res.status})`);
  const list = body.result.records.map((r) => {
    const { lat, lng } = svy21ToWgs84(Number(r.y_coord), Number(r.x_coord));
    return {
      id: r.car_park_no,
      name: r.address,
      lat, lng,
      type: r.car_park_type,
      system: r.type_of_parking_system === "COUPON PARKING" ? "Coupon" : "Electronic",
      shortTerm: r.short_term_parking,
      freeParking: r.free_parking,
      central: HDB_CENTRAL.has(r.car_park_no),
    };
  });
  hdb = { at: Date.now(), list };
  return list;
}

const hhmm = (m) => {
  const h = Math.floor(m / 60) % 24, mm = m % 60;
  return `${String(h % 12 || 12).padStart(2, "0")}.${String(mm).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

// Turn HDB's published rules into the same band format URA uses:
//   $0.60/30 min; central area $1.20/30 min Mon–Sat 7am–5pm; night (10.30pm–7am) capped at $5;
//   free on Sundays/PH where the car park says so; nothing outside its short-term parking hours.
export function hdbBands(cp) {
  if (cp.shortTerm === "NO") return [];
  const DAY = 7 * 60, NIGHT = 22 * 60 + 30;
  const cuts = new Set([DAY, NIGHT]);
  if (cp.central) cuts.add(17 * 60);
  if (cp.shortTerm === "7AM-7PM") cuts.add(19 * 60);
  const freeFrom = /FR 1PM/.test(cp.freeParking) ? 13 * 60 : /FR 7AM/.test(cp.freeParking) ? DAY : null;
  if (freeFrom) cuts.add(freeFrom);
  const t = [...cuts].sort((a, b) => a - b);

  const shortTermOk = (s) =>
    cp.shortTerm === "WHOLE DAY" ||
    (cp.shortTerm === "7AM-10.30PM" && s >= DAY && s < NIGHT) ||
    (cp.shortTerm === "7AM-7PM" && s >= DAY && s < 19 * 60);

  return t.map((s, i) => {
    const e = t[(i + 1) % t.length];
    const night = s === NIGHT;
    const rateFor = (day) => {
      if (!shortTermOk(s)) return null;
      if (day === "sunday" && freeFrom !== null && s >= freeFrom && s < NIGHT) return { rate: 0, mins: 0 };
      const peak = cp.central && day !== "sunday" && s >= DAY && s < 17 * 60;
      return { rate: peak ? 1.2 : 0.6, mins: 30, ...(night ? { cap: 5 } : {}) };
    };
    return { start: hhmm(s), end: hhmm(e), weekday: rateFor("weekday"), saturday: rateFor("saturday"), sunday: rateFor("sunday") };
  });
}

// ---------------------------------------------------------------------------
// Spatial matching
function metres(a, b) {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

// Grid index of ~550 m cells so each lookup only scans neighbouring cells.
function index(items) {
  const cell = 0.005, grid = new Map();
  const key = (la, ln) => `${Math.floor(la / cell)},${Math.floor(ln / cell)}`;
  for (const it of items) {
    if (it.lat == null) continue;
    const k = key(it.lat, it.lng);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(it);
  }
  return (p, maxM) => {
    let best = null;
    const gy = Math.floor(p.lat / cell), gx = Math.floor(p.lng / cell);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++)
      for (const it of grid.get(`${gy + dy},${gx + dx}`) || []) {
        const d = metres(p, it);
        if (d <= maxM && (!best || d < best.d)) best = { it, d };
      }
    return best;
  };
}

/**
 * Attach a `parking` object to each EV location (mutates). Each source is optional:
 * a failure in one only removes that source and is reported in `errors`.
 */
export async function attachParking(locations, { ltaKey, uraKey }) {
  const errors = [];
  const safe = (label, p) => p.catch((e) => { errors.push(`${label}: ${e.message}`); return null; });
  const [live, hdbList, uraList] = await Promise.all([
    safe("Live lots", getLiveLots(ltaKey)),
    safe("HDB info", getHdbInfo()),
    uraKey ? safe("URA rates", getUraCarparks(uraKey)) : Promise.resolve(null),
  ]);

  const hdbById = new Map((hdbList || []).map((h) => [h.id, h]));
  const uraByCode = new Map((uraList || []).map((u) => [u.code, u]));
  const nearestLive = index(live ? [...live.byKey.values()] : []);
  const nearestHdb = index(hdbList || []);
  // URA car parks can have several points (one per street segment).
  const nearestUra = index((uraList || []).flatMap((u) => u.points.map((p) => ({ ...p, u }))));

  const stats = { HDB: 0, URA: 0, LTA: 0, withRates: 0, withLots: 0 };
  for (const loc of locations) {
    let parking = null;

    // 1. Charger essentially inside a URA car park.
    const ura = nearestUra(loc, MAX_M.URA);
    if (ura) {
      const u = ura.it.u;
      parking = { agency: "URA", code: u.code, name: u.name, distance: ura.d, system: u.system, capacity: u.capacity, bands: u.bands, ratesSource: "URA" };
    }

    // 2. Nearest live-lots car park (HDB / mall), using per-agency distance limits.
    if (!parking) {
      const lv = nearestLive(loc, Math.max(MAX_M.HDB, MAX_M.LTA));
      if (lv && lv.d <= (MAX_M[lv.it.agency] ?? 0)) {
        const { agency, id, name } = lv.it;
        parking = { agency, code: id, name, distance: lv.d };
        if (agency === "HDB" && hdbById.has(id)) Object.assign(parking, hdbDetails(hdbById.get(id)));
        if (agency === "URA" && uraByCode.has(id)) {
          const u = uraByCode.get(id);
          Object.assign(parking, { name: u.name, system: u.system, capacity: u.capacity, bands: u.bands, ratesSource: "URA" });
        }
      }
    }

    // 3. HDB car park that isn't in the live feed (rates only).
    if (!parking) {
      const h = nearestHdb(loc, MAX_M.HDB);
      if (h) parking = { agency: "HDB", code: h.it.id, distance: h.d, ...hdbDetails(h.it) };
    }

    if (parking) {
      parking.distance = Math.round(parking.distance);
      parking.liveKey = live?.byKey.has(`${parking.agency}:${parking.code}`) ? `${parking.agency}:${parking.code}` : null;
      loc.parking = parking;
      stats[parking.agency] = (stats[parking.agency] || 0) + 1;
      if (parking.bands?.length) stats.withRates++;
      if (parking.liveKey) stats.withLots++;
    }
  }
  return { stats, errors };
}

function hdbDetails(h) {
  const notes = [];
  if (h.shortTerm === "NO") notes.push("Season parking only: no short-term parking.");
  else if (h.shortTerm !== "WHOLE DAY") notes.push(`Short-term parking ${h.shortTerm} only.`);
  return {
    name: h.name, system: h.system, carparkType: h.type, central: h.central,
    bands: hdbBands(h), ratesSource: "HDB", notes,
  };
}
