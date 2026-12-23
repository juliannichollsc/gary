// "Más conexiones" by REGION — the same groups the Sidebar shows in Conexiones (src/components/Sidebar.tsx MORE_CONNS).
// Owner layout 2026-12-23 for a parallel hunt: T1 = the main block (lanes a b c d), T2 = lane m1 (Global + Latinoamérica),
// T3 = lane m2 (Centroamérica + Norteamérica + Europa + Asia-Pacífico) + Web. A board runs ONLY when the user logged
// into it and its key is in config/easyapply-filter.json → extraBoards; one without a session is skipped (LOGIN-NEEDED)
// and the lane goes on with the rest.
import { readFileSync } from 'node:fs';

export const MORE_BOARDS = {
  torre: { channel: 'Torre', region: 'global', engine: 'torre-jobs.mjs' },
  wellfound: { channel: 'Wellfound', region: 'global', engine: 'wellfound-jobs.mjs' },
  wttj: { channel: 'Welcome to the Jungle', region: 'global' },
  tecla: { channel: 'Tecla', region: 'global' },
  vanhack: { channel: 'VanHack', region: 'global' },
  occ: { channel: 'OCC Mundial', region: 'latam' },
  bumeran: { channel: 'Bumeran', region: 'latam' },
  laborum: { channel: 'Laborum', region: 'latam' },
  catho: { channel: 'Catho', region: 'latam' },
  magneto: { channel: 'Magneto', region: 'latam', engine: 'magneto-jobs.mjs' },
  zonajobs: { channel: 'ZonaJobs', region: 'latam' },
  multitrabajos: { channel: 'Multitrabajos', region: 'latam' },
  chiletrabajos: { channel: 'Chiletrabajos', region: 'latam' },
  trabajando: { channel: 'Trabajando', region: 'latam' },
  infojobsbr: { channel: 'InfoJobs Brasil', region: 'latam' },
  konzerta: { channel: 'Konzerta', region: 'ca' },
  tecoloco: { channel: 'Tecoloco', region: 'ca' },
  ziprecruiter: { channel: 'ZipRecruiter', region: 'na' },
  infojobs: { channel: 'InfoJobs', region: 'eu' },
  stepstone: { channel: 'StepStone', region: 'eu' },
  seek: { channel: 'SEEK', region: 'apac' },
  naukri: { channel: 'Naukri', region: 'apac' },
};
// The two "Más conexiones" lanes of the hunt runner.
export const MORE_LANES = { m1: ['global', 'latam'], m2: ['ca', 'na', 'eu', 'apac'] };

// The user's enabled boards (logged in + confirmed) — config extraBoards, filtered to known keys.
export function enabledBoards(file = 'config/easyapply-filter.json') {
  let extra = [];
  try { extra = JSON.parse(readFileSync(file, 'utf8')).extraBoards || []; } catch { /* no config → none */ }
  return [...new Set((Array.isArray(extra) ? extra : []).map((k) => String(k).trim().toLowerCase()))].filter((k) => MORE_BOARDS[k]);
}
// Runner steps of a "Más conexiones" lane (m1 / m2).
export function moreLaneSteps(lane, boards = enabledBoards()) {
  const regions = MORE_LANES[lane] || [];
  return boards.filter((k) => regions.includes(MORE_BOARDS[k].region)).map((k) => ({
    id: k, channel: MORE_BOARDS[k].channel, engine: MORE_BOARDS[k].engine || 'board-sweep.mjs',
    args: MORE_BOARDS[k].engine ? [] : ['--site', k], out: `output/board-sweep/${k}-jobs.json`, region: MORE_BOARDS[k].region,
  }));
}
