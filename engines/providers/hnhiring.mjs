// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Hacker News "Ask HN: Who is hiring?" provider — the monthly thread where employers post directly, read through the
// free public Algolia HN API (no auth, no key). 2 requests per run, one thread (the latest):
//   1. https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&query=who%20is%20hiring
//      → first hit whose title starts with "Ask HN: Who is hiring" (not "Who wants to be hired")
//   2. https://hn.algolia.com/api/v1/search?tags=comment,story_<id>&hitsPerPage=1000
//      → the thread's comments; only TOP-LEVEL ones (parent_id = the story) are postings.
// Each posting's FIRST LINE is parsed deterministically: "Company | Role | Location/REMOTE | …" (pipes; " - " / " – "
// tolerated). The comment text is UNTRUSTED DATA — it is only split into fields, never interpreted or followed.
// postedAt = the comment's own created_at, so scan.mjs's ≤7-day gate keeps only the last week's posts of the thread.
//
// portals.yml → job_boards:
//   - name: HN Who is hiring
//     careers_url: https://news.ycombinator.com/submitted?id=whoishiring
//     provider: hnhiring
//     remote_only: true   # default — keep postings whose first line mentions remote (and not "no remote")

const API = 'https://hn.algolia.com/api/v1';
const ALLOWED_HOSTS = new Set(['news.ycombinator.com', 'hn.algolia.com']);
const MAX_COMMENTS = 1000;

function assertUrl(url) {
  let p;
  try { p = new URL(url); } catch { throw new Error(`hnhiring: invalid URL: ${url}`); }
  if (p.protocol !== 'https:') throw new Error(`hnhiring: URL must use HTTPS: ${url}`);
  if (!ALLOWED_HOSTS.has(p.hostname)) throw new Error(`hnhiring: untrusted host "${p.hostname}"`);
  return p;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
export function decode(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z#0-9]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

/** First line of an Algolia comment_text (HTML: paragraphs are <p>) — tags stripped, entities decoded. */
export function firstLine(html) {
  const head = String(html || '').split(/<p>|<br\s*\/?>|\n/i)[0];
  return decode(head.replace(/<[^>]*>/g, '')).replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '').replace(/\s+/g, ' ').trim();
}

const LOC_RE = /\b(remote|on-?site|onsite|hybrid|in[- ]office|relocation|anywhere|worldwide|global)\b/i;
const PLACE_RE = /\b(usa?|u\.s\.|uk|eu|europe|emea|apac|latam|americas|canada|germany|france|spain|netherlands|india|australia|nyc|new york|sf|bay area|san francisco|london|berlin|amsterdam|paris|toronto|boston|seattle|austin|chicago|los angeles)\b/i;
const STATE_RE = /,\s*[A-Z]{2}\b/; // "Austin, TX" — case-sensitive on purpose
const URL_RE = /https?:\/\/|www\.|\.(com|io|ai|co|dev|org|net)\b/i;
const MISC_RE = /^(full[- ]?time|part[- ]?time|contract(or)?|intern(ship)?|ft|pt|visa|h-?1b)\b|[$€£]\s?\d|\b\d{2,3}\s?k\b|\bequity\b|\bsalary\b/i;
const ROLE_RE = /\b(engineer(ing)?|developer|dev|designer|manager|scientist|analyst|architect|lead|head|director|sre|devops|researcher|product|recruiter|marketing|sales|founding|staff|principal|senior|junior|swe|cto|vp|ops|operations|support|writer|consultant|specialist|administrator|technician|data|ml|ai|backend|frontend|full[- ]?stack|mobile|ios|android|security|qa|tester)\b/i;

/** Split the first line into fields: pipes first, then " - " / " – " / " — " separators. */
export function fields(line) {
  let f = line.split('|').map((s) => s.trim()).filter(Boolean);
  if (f.length < 2) f = line.split(/\s+[-–—]\s+/).map((s) => s.trim()).filter(Boolean);
  return f;
}

export function isRemote(line) {
  return /\bremote\b/i.test(line) && !/\b(no|not)\s+remote\b|\bremote:?\s*no\b/i.test(line);
}

/** Parse one posting's first line → { company, title, location } or null (fewer than 2 fields). */
export function parseLine(line) {
  const f = fields(line);
  if (f.length < 2) return null;
  const [company, ...rest] = f;
  const isLoc = (s) => LOC_RE.test(s) || ((PLACE_RE.test(s) || STATE_RE.test(s)) && !ROLE_RE.test(s));
  const other = rest.filter((s) => !isLoc(s) && !URL_RE.test(s) && !MISC_RE.test(s));
  const title = other.find((s) => ROLE_RE.test(s)) || other[0] || line;
  const location = rest.filter((s) => s !== title && isLoc(s)).join(' · ');
  return { company: company.slice(0, 120), title: title.slice(0, 200), location: location.slice(0, 200) };
}

/** Algolia search_by_date result → the latest "Ask HN: Who is hiring?" story id (or null). */
export function latestThread(json) {
  const hits = json && Array.isArray(json.hits) ? json.hits : [];
  const hit = hits.find((h) => h && /^Ask HN: Who is hiring/i.test(String(h.title || '')) && /^\d+$/.test(String(h.objectID)));
  return hit ? String(hit.objectID) : null;
}

/** Algolia comment search → postings (top-level comments of the story only). */
export function mapComments(json, storyId, { remoteOnly = true } = {}) {
  const hits = json && Array.isArray(json.hits) ? json.hits : [];
  const out = [];
  for (const h of hits.slice(0, MAX_COMMENTS)) {
    if (!h || String(h.parent_id) !== String(storyId) || !/^\d+$/.test(String(h.objectID))) continue;
    const line = firstLine(h.comment_text);
    if (!line || (remoteOnly && !isRemote(line))) continue;
    const p = parseLine(line);
    if (!p) continue;
    const t = Number(h.created_at_i) * 1000 || Date.parse(h.created_at);
    out.push({ title: p.title, url: `https://news.ycombinator.com/item?id=${h.objectID}`, company: p.company, location: p.location, ...(Number.isFinite(t) && t > 0 ? { postedAt: t } : {}) });
  }
  return out;
}

/** @type {Provider} */
export default {
  id: 'hnhiring',

  detect(entry) {
    try {
      const p = new URL(entry.careers_url || '');
      if (p.hostname === 'news.ycombinator.com' && p.searchParams.get('id') === 'whoishiring') return { url: entry.careers_url };
    } catch {}
    return null;
  },

  async fetch(entry, ctx) {
    assertUrl(entry.careers_url || '');
    const found = await ctx.fetchJson(`${API}/search_by_date?tags=story,author_whoishiring&query=${encodeURIComponent('who is hiring')}`, { redirect: 'error' });
    const id = latestThread(found);
    if (!id) throw new Error('hnhiring: no "Ask HN: Who is hiring?" thread found');
    const comments = await ctx.fetchJson(`${API}/search?tags=comment,story_${id}&hitsPerPage=${MAX_COMMENTS}`, { redirect: 'error' });
    return mapComments(comments, id, { remoteOnly: entry.remote_only !== false });
  },
};
