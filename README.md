# EV Chargers SG

A map of EV charging locations across Singapore, with availability from LTA DataMall and car park rates from HDB and URA.

Live site: GitHub Pages (see the repository's **About** link). Data is rebuilt every ~15 minutes by GitHub Actions.

## How it works

The page is static (`public/index.html`). It loads `data/chargers.json`, which is built from:

| Source | What | Module |
|---|---|---|
| LTA DataMall `EVCBatch` | chargers, plugs, prices, availability | `chargers.js` |
| LTA DataMall `CarParkAvailabilityv2` | car park locations (HDB, URA, malls), used for matching | `parking.js` |
| data.gov.sg "HDB Carpark Information" | HDB car park details; rates estimated from HDB's standard rates | `parking.js` |
| URA Data Service `Car_Park_Details` | URA car park rates | `ura.js`, `svy21.js` |

The API keys are only used at build time and never reach the browser.

- **GitHub Pages:** `.github/workflows/deploy.yml` runs `node build.mjs` every 15 minutes (and on every push to `main`) with the keys from repository secrets, then deploys `dist/`. If LTA fails, the build fails and the previous site stays up.
- **Locally:** `server.js` serves `public/` and builds `data/chargers.json` on request (cached 5 minutes).

## Run locally

```bash
npm start        # live data → http://localhost:3000 (needs .env)
npm run demo     # sample data, no keys needed
npm run build    # build the static site into dist/ (needs .env)
```

Requires Node 18+. No dependencies.

`.env` (never committed):

```
LTA_ACCOUNT_KEY=your-datamall-key
URA_ACCESS_KEY=your-ura-access-key   # optional: URA parking rates
PORT=3000
```

## GitHub setup

1. Repository secrets (**Settings → Secrets and variables → Actions**): `LTA_ACCOUNT_KEY`, and optionally `URA_ACCESS_KEY`.
2. **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. GitHub pauses scheduled workflows in public repos after 60 days without commits. Re-enable it from the **Actions** tab if the data stops updating.

## Features

- Clustered map pins: green (free connectors), amber (all in use), grey (offline); Tesla sites have a red outline
- Your location (blue dot); a locate button on the map recentres on you
- Search any address or postal code (OpenStreetMap Nominatim) to see chargers near it
- Popup: drive time from you or the searched address (OSRM, typical time without traffic), Google Maps / Waze / Apple Maps buttons, and a "Look up parking rates" Google search when there are no official rates
- Search by name, address, postal code or operator; filter by operator, AC/DC, available now, has parking info
- Sort by charging price, availability or distance
- Parking: estimated HDB rates, URA rates (only when the charger is within 10 m of the URA car park), mall car parks identified without rates
- "Possibly private" tag on condo-like site names (a guess from the name; LTA doesn't say)
- Settings: show or hide Tesla chargers
- Resizable, collapsible side panel; light and dark mode

## Known limits

- HDB rates are estimated from HDB's standard rates in `hdbBands()` in `parking.js`. Check them against HDB's published rates.
- Public holidays aren't detected; "rate now" uses the weekday rate.
- Map images come from OpenStreetMap's tile servers, which are for light use only.
