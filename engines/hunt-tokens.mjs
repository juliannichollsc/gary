#!/usr/bin/env node
// hunt-tokens.mjs — the hunt's LLM tokens MEASURED, not estimated (0 tokens; owner note 2026-12-23: "the last metric didn't
// record the tokens; even with parallelism the data must add up across all of them"). An agent can't know its own usage
// and a terminal that closes never reports it — but the terminal CLI keeps a transcript with the REAL usage of every reply.
// This sums the usage of EVERY session of the project (all terminals: T1, T2, T3, restarted ones) inside the hunt window,
// each reply counted once (a reply is written once per content block with the same id → deduped by message id).
//   tokens = input + cache WRITES + output   (new context the model processed + what it wrote)
//   cache reads are the same context re-read every turn → reported apart (`cacheRead`), never added (×40 inflation).
// Supported transcript: Claude Code (~/.claude/projects/<cwd with / and . as ->/*.jsonl; $GARY_CLAUDE_PROJECTS overrides
// the folder). Other CLIs (gemini, opencode, codex…) → `measured: false` and the terminals' own --done reports stand.
// Only this project's folder is read (the GARY workspace = job-search chats; project-change sessions live elsewhere), only
// the usage/model/timestamp fields are kept — never message text.
//   node engines/hunt-tokens.mjs --since <ISO> [--until <ISO>] [--json]
//   node engines/hunt-tokens.mjs --session <row> --since <ISO> [--until <ISO>] --write   → sets the row's tokens + model
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const projectDir = (cwd = process.cwd()) =>
  process.env.GARY_CLAUDE_PROJECTS || path.join(os.homedir(), '.claude', 'projects', cwd.replace(/[/\\.:]/g, '-'));

export function measure({ since, until = new Date().toISOString(), dir = projectDir() } = {}) {
  const from = Date.parse(since), to = Date.parse(until);
  const out = { measured: false, tokens: 0, input: 0, cacheWrite: 0, output: 0, cacheRead: 0, replies: 0, sessions: 0, models: [] };
  if (!existsSync(dir) || !Number.isFinite(from)) return out;
  const seen = new Set(), models = new Set(), sessions = new Set();
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.jsonl'))) {
    const p = path.join(dir, f);
    try { if (statSync(p).mtimeMs < from) continue; } catch { continue; }
    let text = '';
    try { text = readFileSync(p, 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      if (!line.includes('"usage"')) continue;
      let j; try { j = JSON.parse(line); } catch { continue; }
      const u = j?.message?.usage;
      if (j.type !== 'assistant' || !u) continue;
      const t = Date.parse(j.timestamp);
      if (!(t >= from && t <= to)) continue;
      const id = j.message.id || j.uuid;
      if (seen.has(id)) continue;
      seen.add(id); sessions.add(f);
      if (j.message.model && !/^<synthetic>$/.test(j.message.model)) models.add(j.message.model);
      out.input += u.input_tokens || 0; out.cacheWrite += u.cache_creation_input_tokens || 0;
      out.output += u.output_tokens || 0; out.cacheRead += u.cache_read_input_tokens || 0;
    }
  }
  out.replies = seen.size; out.sessions = sessions.size; out.models = [...models];
  out.tokens = out.input + out.cacheWrite + out.output;
  out.measured = out.replies > 0;
  return out;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const argv = process.argv.slice(2);
  const arg = (k, d = '') => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
  const since = arg('--since'), until = arg('--until', new Date().toISOString());
  if (!since) { console.error('usage: hunt-tokens.mjs --since <ISO> [--until <ISO>] [--json] | --session <row> --since <ISO> [--until <ISO>] --write'); process.exit(1); }
  const m = measure({ since, until });
  if (argv.includes('--json')) { console.log(JSON.stringify(m, null, 2)); process.exit(0); }
  console.log(m.measured
    ? `tokens: ${m.tokens} (input ${m.input} + cache writes ${m.cacheWrite} + output ${m.output}) · cache reads ${m.cacheRead} apart · ${m.replies} replies in ${m.sessions} session(s) · ${m.models.join('+') || 'model ?'}`
    : `tokens: not measurable here (no Claude Code transcript in ${projectDir()} for that window) — keep the terminals' own reports.`);
  if (argv.includes('--write') && m.measured) {
    const session = arg('--session');
    if (!session) { console.error('--write needs --session <row>'); process.exit(1); }
    const { withFileLock, writeAtomic } = await import('./_hunt-session.mjs');
    const { updateMetrics } = await import('./merge-offers.mjs');
    const MET = process.env.GARY_METRICS_FILE || 'data/metrics.md';
    withFileLock('hunt-stores', () => {
      const r = updateMetrics(existsSync(MET) ? readFileSync(MET, 'utf8') : '', { session, tokens: m.tokens, model: m.models.join('+') });
      writeAtomic(MET, r.text);
      console.log(`metrics: ${r.line}`);
    });
  }
}
