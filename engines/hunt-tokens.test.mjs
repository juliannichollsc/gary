// Offline test for engines/hunt-tokens.mjs (0 tokens; temp transcripts, never the real ones): node engines/hunt-tokens.test.mjs
import { measure } from './hunt-tokens.mjs';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
let fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` → got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };
const dir = mkdtempSync(path.join(tmpdir(), 'gary-tok-'));
const reply = (id, ts, u, model = 'claude-x') => JSON.stringify({ type: 'assistant', timestamp: ts, message: { id, model, usage: u, content: [{ type: 'text', text: 'never read' }] } });
const U = (i, cw, o, cr) => ({ input_tokens: i, cache_creation_input_tokens: cw, output_tokens: o, cache_read_input_tokens: cr });
// T1: one reply written twice (two content blocks, same id) + one reply BEFORE the hunt
writeFileSync(path.join(dir, 't1.jsonl'), [reply('a', '2026-12-23T10:00:00Z', U(10, 100, 50, 9000)), reply('a', '2026-12-23T10:00:00Z', U(10, 100, 50, 9000)),
  reply('old', '2026-12-23T08:00:00Z', U(999, 999, 999, 999)), '{"type":"user","message":{"content":"hola"}}'].join('\n'));
// T2 (closed without --done) and T3 (another model)
writeFileSync(path.join(dir, 't2.jsonl'), reply('b', '2026-12-23T10:30:00Z', U(5, 200, 40, 7000)));
writeFileSync(path.join(dir, 't3.jsonl'), reply('c', '2026-12-23T11:00:00Z', U(1, 300, 10, 1000), 'gemini-y') + '\n' + reply('late', '2026-12-23T13:00:00Z', U(1, 1, 1, 1)));
const m = measure({ since: '2026-12-23T09:00:00Z', until: '2026-12-23T12:00:00Z', dir });
eq('sums EVERY terminal in the window, each reply once, cache reads apart',
  [m.tokens, m.input, m.cacheWrite, m.output, m.cacheRead, m.replies, m.sessions], [10 + 100 + 50 + 5 + 200 + 40 + 1 + 300 + 10, 16, 600, 100, 17000, 3, 3]);
eq('models joined', m.models.sort(), ['claude-x', 'gemini-y']);
eq('no transcripts → not measured (the terminals\' own reports stand)', measure({ since: '2026-12-23T09:00:00Z', dir: path.join(dir, 'none') }).measured, false);
rmSync(dir, { recursive: true, force: true });
console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
