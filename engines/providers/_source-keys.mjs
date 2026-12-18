// Optional job-source API keys (docs/api-keys.md) — shared helper, never loaded as a provider (_ prefix).
// Owner decision 2026-12-15: the user's keys live in a USER-ONLY file outside the project, written by Settings →
// Claves de fuentes (Rust save_source_key, Unix mode 0600): <config dir>/gary/source-keys.json
//   Linux/macOS: $XDG_CONFIG_HOME or ~/.config · Windows: %APPDATA%   ·   override: GARY_SOURCE_KEYS_FILE
// An env var (GARY_JOOBLE_KEY) wins — for running engines outside the app.
// Values are never logged; the runtime CLI is denied reading the file (.claude/settings.json).
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ENV = { jooble: 'GARY_JOOBLE_KEY', reed: 'GARY_REED_KEY' };

export function sourceKeysPath() {
  if (process.env.GARY_SOURCE_KEYS_FILE) return process.env.GARY_SOURCE_KEYS_FILE;
  const base = process.platform === 'win32'
    ? (process.env.APPDATA || os.tmpdir())
    : (process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'));
  return path.join(base, 'gary', 'source-keys.json');
}

// Jooble keys are PER COUNTRY SITE (2026-12-17): `jooble` = jooble.org (US), `jooble_<cc>` = <cc>.jooble.org
// (env GARY_JOOBLE_KEY_<CC>). Settings → Claves de fuentes saves one per country the user registered on.
export const JOOBLE_COUNTRIES = ['co', 'mx', 'ar', 'cl', 'pe', 'ec', 've', 'uy', 'pa', 'cr', 'br', 'es', 'uk', 'ca', 'de', 'fr', 'nl', 'it', 'ie', 'pt', 'au', 'in'];
export const joobleKeyId = (host) => { const cc = (String(host).match(/^([a-z]{2})\.jooble\.org$/) || [])[1]; return cc ? `jooble_${cc}` : 'jooble'; };

/** @param {string} id 'jooble' | 'jooble_<cc>' | 'reed' @returns {string} '' when not set */
export function sourceKey(id) {
  const envName = ENV[id] || (/^jooble_[a-z]{2}$/.test(id) ? `GARY_JOOBLE_KEY_${id.slice(7).toUpperCase()}` : '');
  const fromEnv = String(process.env[envName] || '').trim();
  if (fromEnv) return fromEnv;
  try { return String(JSON.parse(readFileSync(sourceKeysPath(), 'utf8'))[id] || '').trim(); } catch { return ''; }
}
