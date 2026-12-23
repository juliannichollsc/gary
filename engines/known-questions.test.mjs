// Offline test for engines/known-questions.mjs (0 tokens, no files touched): node engines/known-questions.test.mjs
import { collect, reFor, norm } from './known-questions.mjs';
let fail = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` → got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`); };
const apf = { pending: [
  { url: 'https://co.indeed.com/viewjob?jk=1', when: '2026-12-01', fields: [{ label: 'Years of experience with React? *', policy: 'UNKNOWN' }, { label: 'resume-file.pdf', policy: 'UNKNOWN' }] },
  { url: 'https://www.linkedin.com/jobs/view/2', when: '2026-12-02', fields: [{ label: 'years of experience with react', policy: 'UNKNOWN' }, { label: 'Type the word ORANGE to prove you are human', policy: 'ASK_USER' }] },
] };
const ct = { at: '2026-12-03', questions: [{ label: '¿Cuál es tu aspiración salarial?', why: 'ASK_USER', options: ['1-2M', '2-3M'] }] };
const q = collect({ apf, indeed: {}, ct });
eq('same question from two sites is ONE entry, counted twice', [q[0].label, q[0].count, q[0].sites], ['Years of experience with React? *', 2, ['indeed', 'linkedin']]);
eq('file names and human-verification questions are never in the catalog', q.some((x) => /\.pdf|human/i.test(x.label)), false);
eq('options kept', q.find((x) => x.sites.includes('computrabajo')).options, ['1-2M', '2-3M']);
eq('re matches the label as the engines read it', new RegExp(reFor('Years of experience with React? *'), 'i').test(norm('Years of  experience with React')), true);
console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
