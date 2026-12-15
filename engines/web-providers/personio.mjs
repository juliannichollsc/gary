// @ts-check
/** @typedef {import('../providers/_types.js').Provider} Provider */

// Personio provider (Web channel only — NOT loaded by scan.mjs).
// Public per-tenant XML feed: GET https://<tenant>.jobs.personio.(de|com)/xml → <workzag-jobs><position><id><name>
// <office><createdAt><jobDescriptions>… (verified 2026-12-04 on a live tenant). Role page = /job/<id>.

const HOST_RE = /^[a-z0-9][a-z0-9-]*\.jobs\.personio\.(?:de|com)$/;

export function xmlUrlOf(careersUrl) {
  try { const u = new URL(careersUrl || ''); return u.protocol === 'https:' && HOST_RE.test(u.hostname) ? `https://${u.hostname}/xml` : null; } catch { return null; }
}
const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}>(?:\\s*<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>\\s*)?</${name}>`));
  return m ? m[1].trim() : '';
};

/** @param {string} xml @param {string} company @param {string} host */
export function parsePersonioXml(xml, company, host) {
  return [...String(xml).matchAll(/<position>([\s\S]*?)<\/position>/g)].map(([, p]) => {
    const id = tag(p, 'id');
    const t = Date.parse(tag(p, 'createdAt'));
    const descriptionHtml = [...p.matchAll(/<jobDescription>([\s\S]*?)<\/jobDescription>/g)].map(([, d]) => `<h3>${tag(d, 'name')}</h3>${tag(d, 'value')}`).join('\n');
    return { id, title: tag(p, 'name'), url: /^\d+$/.test(id) ? `https://${host}/job/${id}` : '', company,
      location: [tag(p, 'office'), tag(p, 'schedule')].filter(Boolean).join(' · '), ...(Number.isFinite(t) ? { postedAt: t } : {}), descriptionHtml };
  });
}

/** @type {Provider} */
export default {
  id: 'personio',
  detect(entry) { const u = xmlUrlOf(entry.careers_url); return u ? { url: u } : null; },
  async fetch(entry, ctx) {
    const u = xmlUrlOf(entry.careers_url);
    if (!u) throw new Error(`personio: cannot derive the XML feed for ${entry.name}`);
    return parsePersonioXml(await ctx.fetchText(u, { redirect: 'error' }), entry.name, new URL(u).hostname).map(({ descriptionHtml, id, ...j }) => j);
  },
};
