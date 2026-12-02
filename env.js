// Minimal .env loader (no dependency). Values already in the environment win,
// so GitHub Actions secrets are never overridden by a stray file.
import { existsSync, readFileSync } from "node:fs";

export function loadEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
