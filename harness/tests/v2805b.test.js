/**
 * Registration Listing PDF (David, 2026-12-30): meet-wide heading and event codes.
 *
 *   A  Heading reads "All Events", never the name of the event it was printed
 *      from, by name and by bib, and is the same from every event of the meet
 *   B  One moguls and one duals competition: M1 and DM1 for men AND women;
 *      M2 and DM2 never appear
 *   C  Two moguls competitions: M1 is the earlier event_date and M2 the later,
 *      for both genders, even when the later one was created first
 */
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { Checks } = require('../lib/checks');
const { Instance } = require('../lib/instance');
const { Api } = require('../lib/client');

const SCRATCH = path.join(__dirname, '..', '.scratch', 'v2805b');

async function main() {
  fs.mkdirSync(SCRATCH, { recursive: true });
  const c = new Checks('v2805b');
  const cloud = new Instance({ name: 'v2805b-cloud', port: 3492, mode: 'cloud' });
  await cloud.start();
  const api = new Api(cloud.base);
  const list = async (eventId, sort, file) => {
    const r = await fetch(`${cloud.base}/api/pdf/registration`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId, options: { sort } }),
    });
    c.eq(r.status, 200, `${file}: 200`);
    const f = path.join(SCRATCH, file);
    fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
    return execFileSync('pdftotext', ['-layout', f, '-']).toString().replace(/Generated [^\n]*/g, '');
  };
  const codes = (text, last) => {
    const line = text.split('\n').find(l => l.includes(`${last},`)) || '';
    return (line.match(/\b(?:DM|AE|M)\d*(?=\s*(?:,|$))/g) || []).sort().join(' ');
  };
  const mkEvent = async (mid, discipline, gender, date, name) => {
    const e = await api.must('POST', `/api/meets/${mid}/events`, { discipline, gender, division: 'Comp Series', name });
    await api.must('PUT', `/api/meets/${mid}/events/${e.id}`, { event_date: date });
    return e.id;
  };
  let n = 0;
  const mkAthlete = async (last, gender, eventIds) => {
    n++;
    const a = await api.must('POST', '/api/athletes', { first_name: 'Test', last_name: last, gender, birth_year: 2010, ussa_num: `88000${10 + n}`, club: 'Test Club' });
    for (const id of eventIds) await api.must('POST', `/api/events/${id}/registrations`, { athlete_id: a.id, bib_number: n });
  };

  try {
    const m1 = await api.must('POST', '/api/meets', { name: 'One Of Each', date: '2027-01-03', location: 'Test', meet_ranking: 'C' });
    const mm = await mkEvent(m1.id, 'mogul', 'M', '2027-01-03', 'Comp Series Male Mogul');
    const fm = await mkEvent(m1.id, 'mogul', 'F', '2027-01-03', 'Comp Series Female Mogul');
    const md = await mkEvent(m1.id, 'dual_mogul', 'M', '2027-01-04', 'Comp Series Male Dual Mogul');
    const fd = await mkEvent(m1.id, 'dual_mogul', 'F', '2027-01-04', 'Comp Series Female Dual Mogul');
    await mkAthlete('Manboth', 'M', [mm, md]);
    await mkAthlete('Womanboth', 'F', [fm, fd]);
    await mkAthlete('Womanmogul', 'F', [fm]);
    const texts = [];
    for (const [id, tag] of [[mm, 'mm'], [fm, 'fm'], [md, 'md'], [fd, 'fd']]) texts.push(await list(id, 'alpha', `one_${tag}.pdf`));
    c.ok(/All Events\s+\S+\s+Registration List \(by Name\)/.test(texts[0]), 'A: heading reads All Events, by Name');
    c.ok(texts.every(t => !/Comp Series/.test(t)), 'A: no event name anywhere on the list');
    c.ok(texts.every(t => t === texts[0]), 'A: identical whichever event it is printed from');
    c.ok(/All Events\s+\S+\s+Registration List \(by Bib\)/.test(await list(fm, 'bib', 'one_bib.pdf')), 'A: heading reads All Events, by Bib');
    c.eq(codes(texts[0], 'Manboth'), 'DM1 M1', 'B: man in both is M1, DM1');
    c.eq(codes(texts[0], 'Womanboth'), 'DM1 M1', 'B: woman in both is M1, DM1');
    c.eq(codes(texts[0], 'Womanmogul'), 'M1', 'B: woman in moguls only is M1');
    c.ok(!/\bD?M2\b/.test(texts[0]), 'B: no M2 or DM2 with one competition of each');

    const m2 = await api.must('POST', '/api/meets', { name: 'Two Moguls', date: '2027-02-06', location: 'Test', meet_ranking: 'C' });
    const f2 = await mkEvent(m2.id, 'mogul', 'F', '2027-02-07', 'Women Sunday');   // later date, created first
    const b2 = await mkEvent(m2.id, 'mogul', 'M', '2027-02-07', 'Men Sunday');
    const f1 = await mkEvent(m2.id, 'mogul', 'F', '2027-02-06', 'Women Saturday');
    const b1 = await mkEvent(m2.id, 'mogul', 'M', '2027-02-06', 'Men Saturday');
    await mkAthlete('Womansat', 'F', [f1]);
    await mkAthlete('Womansun', 'F', [f2]);
    await mkAthlete('Mansat', 'M', [b1]);
    await mkAthlete('Mansun', 'M', [b2]);
    await mkAthlete('Manweekend', 'M', [b1, b2]);
    const t2 = await list(f1, 'alpha', 'two.pdf');
    c.eq(codes(t2, 'Womansat'), 'M1', 'C: woman, earlier date is M1');
    c.eq(codes(t2, 'Womansun'), 'M2', 'C: woman, later date is M2');
    c.eq(codes(t2, 'Mansat'), 'M1', 'C: man, earlier date is M1');
    c.eq(codes(t2, 'Mansun'), 'M2', 'C: man, later date is M2');
    c.eq(codes(t2, 'Manweekend'), 'M1 M2', 'C: man in both is M1, M2');
    c.ok(!/\bM[34]\b/.test(t2), 'C: no M3 or M4');
    c.eq(cloud.log.filter(l => /TypeError|ReferenceError/.test(l)).length, 0, 'no server errors in the log');
  } finally {
    await cloud.stop().catch(() => {});
  }
  return c;
}

module.exports = { main };
