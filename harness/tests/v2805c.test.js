/**
 * Run Order (Single Space) PDF: use the width of the page (David, 2026-12-30).
 *
 *   A  A field that fits in one column (1 to 54) prints full width, on one page,
 *      with every name and club complete
 *   B  Larger fields (55 to 200) use two or three columns, then more pages
 *      (before this change 55 or more athletes ran to dozens of pages: each
 *      column started where the one before it ended)
 *   C  At every size and in both sort orders: every athlete once, in order,
 *      one line per athlete (nothing wraps into the next row), inside the page
 */
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { Checks } = require('../lib/checks');
const { Instance } = require('../lib/instance');
const { Api } = require('../lib/client');

const SCRATCH = path.join(__dirname, '..', '.scratch', 'v2805c');
const LAST = ['Rueggeberg', 'Wannamaker', "O'Farrell", 'Steinmetz', 'Christine', 'Henderson', 'Carrington', 'Lim', 'Middledorf', 'Salthouse'];
const FIRST = ['Kai Michael', 'Jake Parker', 'Alexander', 'Benjamin', 'Bo', 'Francesca', 'Stephen'];
const CLUBS = ['Steamboat Springs Winter Sports Club', 'Aspen Valley Ski and Snowboard Club', 'Ski and Snowboard Club Vail', 'Team Summit Colorado'];

async function main() {
  fs.mkdirSync(SCRATCH, { recursive: true });
  const c = new Checks('v2805c');
  const cloud = new Instance({ name: 'v2805c-cloud', port: 3493, mode: 'cloud' });
  await cloud.start();
  const api = new Api(cloud.base);
  try {
    let num = 0;
    for (const n of [1, 35, 51, 54, 55, 60, 120, 200]) {
      const meet = await api.must('POST', '/api/meets', { name: `Field ${n}`, location: 'Test', date: '2027-01-03', meet_ranking: 'C' });
      const ev = await api.must('POST', `/api/meets/${meet.id}/events`, { discipline: 'mogul', gender: 'M', division: 'comp_series', name: 'Comp Series Male Mogul' });
      const regs = [];
      const people = [];
      for (let i = 0; i < n; i++) {
        num++;
        const p = { last: LAST[i % LAST.length], first: FIRST[i % FIRST.length], club: CLUBS[i % CLUBS.length], bib: 9000 + i };
        const a = await api.must('POST', '/api/athletes', { first_name: p.first, last_name: p.last, gender: 'M', birth_year: 2010, ussa_num: String(8900000 + num), club: p.club, confirm: true });
        regs.push(await api.must('POST', `/api/events/${ev.id}/registrations`, { athlete_id: a.id, bib_number: p.bib }));
        people.push(p);
      }
      await api.must('PUT', `/api/events/${ev.id}/registrations/reorder`, regs.map((r, i) => ({ id: r.id, run_order: i + 1 })));

      for (const sort of ['run_order', 'alpha']) {
        const tag = `${n} athletes, ${sort}`;
        const r = await fetch(`${cloud.base}/api/pdf/run-order`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ eventId: ev.id, options: { runNumber: 1, sort } }) });
        c.eq(r.status, 200, `${tag}: 200`);
        const f = path.join(SCRATCH, `field_${n}_${sort}.pdf`);
        fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
        const xml = execFileSync('pdftotext', ['-bbox', f, '-'], { maxBuffer: 1 << 26 }).toString();
        const pages = xml.split('<page ').slice(1).map(pg => [...pg.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)<\/word>/g)]
          .map(m => ({ x: +m[1], y: +m[2], x2: +m[3], t: m[5].replace(/&apos;|&#39;/g, "'") })));
        // Athlete words sit between the blue heading (Name / Rep) and the count line
        const bibs = [];
        let stray = 0, outside = 0;
        for (const words of pages) {
          const top = Math.min(...words.filter(w => w.t === 'Rep').map(w => w.y));
          // leave out the page footer and the "Male = n, Female = n" line
          const count = words.find(w => w.t === 'Male' && w.y > top);
          const body = words.filter(w => w.y > top + 4 && w.y < 740
            && !(count && Math.abs(w.y - count.y) < 1 && w.x >= count.x && w.x < count.x + 100));
          const bibWords = body.filter(w => /^9\d{3}$/.test(w.t));
          const rows = [...new Set(bibWords.map(w => Math.round(w.y * 10)))];
          stray += body.filter(w => !rows.some(y => Math.abs(y - w.y * 10) <= 10)).length;
          outside += body.filter(w => w.x < 35 || w.x2 > 577).length;
          bibWords.sort((a, b) => Math.round(a.x / 90) - Math.round(b.x / 90) || a.y - b.y).forEach(w => bibs.push(+w.t));
        }
        const want = sort === 'run_order' ? people.map(p => p.bib)
          : [...people].sort((a, b) => a.last.localeCompare(b.last) || a.first.localeCompare(b.first)).map(p => p.bib);
        c.eq(new Set(bibs).size === n && bibs.length === n, true, `C: ${tag}: every athlete once`);
        if (sort === 'run_order') c.deepEq(bibs, want, `C: ${tag}: in order`);
        c.eq(stray, 0, `C: ${tag}: one line per athlete, nothing wraps`);
        c.eq(outside, 0, `C: ${tag}: inside the page margins`);
        const heads = pages[0].filter(w => w.t === 'Rep').length;
        const text = execFileSync('pdftotext', ['-layout', f, '-']).toString().replace(/ +/g, ' ');
        if (n <= 54) {
          c.eq(heads, 1, `A: ${tag}: one full-width column`);
          c.eq(pages.length, 1, `A: ${tag}: one page`);
          c.ok(pages[0].find(w => w.t === 'Rep').x > 300, `A: ${tag}: Rep starts past the middle of the page`);
          c.ok(people.every(p => text.includes(`${p.last.toUpperCase()},${p.first} ${p.club}`)), `A: ${tag}: every name and club complete`);
        } else {
          c.eq(heads, n <= 60 ? 2 : 3, `B: ${tag}: columns`);
          c.eq(pages.length, n === 200 ? 2 : 1, `B: ${tag}: pages`);
        }
      }
    }
    c.eq(cloud.log.filter(l => /TypeError|ReferenceError/.test(l)).length, 0, 'no server errors in the log');
  } finally {
    await cloud.stop().catch(() => {});
  }
  return c;
}

module.exports = { main };
