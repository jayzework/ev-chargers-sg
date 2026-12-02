// SVY21 (Singapore's national grid) → WGS84 lat/lng.
// Standard transverse-Mercator inverse using SLA's published SVY21 parameters.

const a = 6378137;
const f = 1 / 298.257223563;
const oLat = 1.366666; // origin latitude (deg)
const oLon = 103.833333; // origin longitude (deg)
const oN = 38744.572; // false northing
const oE = 28001.642; // false easting
const k = 1.0;

const b = a * (1 - f);
const e2 = 2 * f - f * f;
const e4 = e2 * e2;
const e6 = e4 * e2;
const A0 = 1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256;
const A2 = (3 / 8) * (e2 + e4 / 4 + (15 * e6) / 128);
const A4 = (15 / 256) * (e4 + (3 * e6) / 4);
const A6 = (35 * e6) / 3072;
const rad = Math.PI / 180;

const meridianDist = (latR) =>
  a * (A0 * latR - A2 * Math.sin(2 * latR) + A4 * Math.sin(4 * latR) - A6 * Math.sin(6 * latR));
const M0 = meridianDist(oLat * rad);

export function svy21ToWgs84(N, E) {
  const Nprime = N - oN;
  const Mprime = M0 + Nprime / k;
  const n = (a - b) / (a + b);
  const n2 = n * n, n3 = n2 * n, n4 = n3 * n;
  const G = a * (1 - n) * (1 - n2) * (1 + (9 * n2) / 4 + (225 * n4) / 64) * rad;
  const sigma = (Mprime * Math.PI) / (180 * G);
  const latPrime =
    sigma +
    ((3 * n) / 2 - (27 * n3) / 32) * Math.sin(2 * sigma) +
    ((21 * n2) / 16 - (55 * n4) / 32) * Math.sin(4 * sigma) +
    ((151 * n3) / 96) * Math.sin(6 * sigma) +
    ((1097 * n4) / 512) * Math.sin(8 * sigma);

  const sinLP = Math.sin(latPrime);
  const rhoP = (a * (1 - e2)) / Math.pow(1 - e2 * sinLP * sinLP, 1.5);
  const vP = a / Math.sqrt(1 - e2 * sinLP * sinLP);
  const psiP = vP / rhoP;
  const psiP2 = psiP * psiP, psiP3 = psiP2 * psiP, psiP4 = psiP3 * psiP;
  const tP = Math.tan(latPrime);
  const tP2 = tP * tP, tP4 = tP2 * tP2, tP6 = tP4 * tP2;
  const Eprime = E - oE;
  const x = Eprime / (k * vP);
  const x2 = x * x, x3 = x2 * x, x5 = x3 * x2, x7 = x5 * x2;

  const latFactor = tP / (k * rhoP);
  const lat =
    latPrime -
    latFactor * ((Eprime * x) / 2) +
    latFactor * ((Eprime * x3) / 24) * (-4 * psiP2 + 9 * psiP * (1 - tP2) + 12 * tP2) -
    latFactor * ((Eprime * x5) / 720) *
      (8 * psiP4 * (11 - 24 * tP2) - 12 * psiP3 * (21 - 71 * tP2) + 15 * psiP2 * (15 - 98 * tP2 + 15 * tP4) +
        180 * psiP * (5 * tP2 - 3 * tP4) + 360 * tP4) +
    latFactor * ((Eprime * x7) / 40320) * (1385 - 3633 * tP2 + 4095 * tP4 + 1575 * tP6);

  const secLP = 1 / Math.cos(lat);
  const lon =
    oLon * rad +
    secLP * x -
    secLP * (x3 / 6) * (psiP + 2 * tP2) +
    secLP * (x5 / 120) * (-4 * psiP3 * (1 - 6 * tP2) + psiP2 * (9 - 68 * tP2) + 72 * psiP * tP2 + 24 * tP4) -
    secLP * (x7 / 5040) * (61 + 662 * tP2 + 1320 * tP4 + 720 * tP6);

  return { lat: lat / rad, lng: lon / rad };
}
