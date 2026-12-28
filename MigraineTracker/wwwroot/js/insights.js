// "Deep dive": the wall of stats under the graph. The math is in stats.js; this file only draws it.
// Every mark carries a data-tip; tap or hover shows it. Whiskers are 95% ranges.
import { analyze, overall, START_BLOCKS } from './stats.js';

const NS = 'http://www.w3.org/2000/svg';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYNAMES = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
const ORDER = [1, 2, 3, 4, 5, 6, 0];
const BLOCK_WORDS = ['on waking', 'in the morning', 'in the afternoon', 'in the evening', 'at night'];

const date = (d, year = true) => { const t = new Date(d * 86400000); return `${MONTHS[t.getUTCMonth()]} ${t.getUTCDate()}${year ? `, ${t.getUTCFullYear()}` : ''}`; };
const dates = (a, b) => a === b ? date(a) : `${date(a, new Date(a * 86400000).getUTCFullYear() !== new Date(b * 86400000).getUTCFullYear())} – ${date(b)}`;
const f1 = x => Number.isFinite(x) ? (Math.round(x * 10) / 10).toString() : '–';
const pc = x => Number.isFinite(x) ? `${Math.round(x * 100)}%` : '–';
const pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const range = r => `95% range ${pc(r.lo)}–${pc(r.hi)}`;
const pText = p => p < 0.001 ? 'p < 0.001' : `p = ${p.toFixed(p < 0.1 ? 3 : 2)}`;
const verdict = p => p == null ? ['Too few to tell', 'none'] : p < 0.01 ? ['Very likely real', 'strong'] : p < 0.05 ? ['Likely real', 'good'] : p < 0.2 ? ['Maybe', 'weak'] : ['Could be chance', 'none'];
const hourName = h => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`;

function el(tag, attrs, parent, text) {
    const e = tag.startsWith('svg:') ? document.createElementNS(NS, tag.slice(4)) : document.createElement(tag);
    for (const [k, v] of Object.entries(attrs ?? {})) if (v != null) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    parent?.appendChild(e);
    return e;
}

// Resolves once the styles are in, so the cards are never drawn unstyled (say, new code beside an older cached app.css).
let styles;
const loadStyles = () => styles ??= new Promise(done => {
    const link = el('link', { rel: 'stylesheet', href: 'css/deep-dive.css' });
    link.onload = () => done(true);
    link.onerror = () => { link.remove(); styles = null; done(false); };
    document.head.appendChild(link);
});

export function mountInsights(root) {
    root.hidden = true;
    let styled = false, gone = false;
    loadStyles().then(ok => { if (gone || !ok) return; styled = true; root.hidden = false; draw(true); });
    let data = null, rangeA = 0, rangeB = 0, scope = 'all', timer = 0, width = 0, drawn = '';
    try { if (localStorage.getItem('mt.deepScope') === 'range') scope = 'range'; } catch { }

    const top = el('div', { class: 'dd-top' }, root);
    el('h2', {}, top, 'Deep dive');
    const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Days used for the deep dive' }, top);
    const btns = [['all', 'All time'], ['range', 'Graph range']].map(([k, label]) => {
        const b = el('button', { type: 'button' }, seg, label);
        b.addEventListener('click', () => { scope = k; try { localStorage.setItem('mt.deepScope', k); } catch { } draw(true); });
        return [k, b];
    });
    const sub = el('p', { class: 'dd-sub' }, root);
    const body = el('div', { class: 'dd-body' }, root);
    const tip = el('div', { class: 'dd-tip', role: 'status', hidden: '' }, root);

    // ---- Tooltip: one for every mark ----
    let tipFor = null;
    function showTip(t) {
        tipFor?.classList.remove('on');
        tipFor = t;
        if (!t) { tip.hidden = true; return; }
        t.classList.add('on');
        tip.textContent = t.getAttribute('data-tip');
        tip.hidden = false;
        const box = root.getBoundingClientRect(), m = t.getBoundingClientRect();
        tip.style.left = `${Math.max(0, Math.min(box.width - tip.offsetWidth, m.left + m.width / 2 - box.left - tip.offsetWidth / 2))}px`;
        tip.style.top = `${m.top - box.top - tip.offsetHeight - 6}px`;
    }
    const mark = e => e.target.closest?.('[data-tip]');
    const onOver = e => { if (e.pointerType === 'mouse') showTip(mark(e)); };
    const onClick = e => { const t = mark(e); showTip(t && t === tipFor && !tip.hidden ? null : t); };
    const onLeave = e => { if (e.pointerType === 'mouse') showTip(null); };
    root.addEventListener('pointerover', onOver);
    root.addEventListener('click', onClick);
    root.addEventListener('pointerleave', onLeave);

    // ---- Building blocks ----
    let grid;
    function section(title, note) {
        const s = el('section', { class: 'dd-section' }, body);
        el('h3', { class: 'dd-h' }, s, title);
        if (note) el('p', { class: 'viz-note' }, s, note);
        grid = el('div', { class: 'dd-grid' }, s);
    }
    function card(title, note, wide) {
        const c = el('section', { class: `viz-box${wide ? ' wide' : ''}` }, grid);
        el('h4', {}, c, title);
        if (note) el('p', { class: 'viz-note' }, c, note);
        return c;
    }
    const foot = (c, text) => el('p', { class: 'dd-foot' }, c, text);
    const badge = (parent, [text, cls]) => el('span', { class: `dd-badge ${cls}` }, parent, text);
    function stat(parent, value, label, note) {
        const t = el('div', { class: 'dd-stat' }, parent);
        el('b', {}, t, value); el('span', {}, t, label); if (note) el('small', {}, t, note);
    }
    // Horizontal bars. rows: { label, p, lo, hi, text, tip, on }
    function hbars(c, rows, max) {
        max ??= Math.max(0.0001, ...rows.map(r => Number.isFinite(r.hi) ? r.hi : r.p || 0));
        for (const r of rows) {
            const row = el('div', { class: 'hbar dd-hbar', 'data-tip': r.tip }, c);
            el('span', { class: 'hbar-label' }, row, r.label);
            const track = el('span', { class: 'hbar-track' }, row);
            if (Number.isFinite(r.p)) {
                const fill = el('span', { class: `hbar-fill${r.on === false ? ' dim' : ''}` }, track);
                fill.style.width = `${r.p / max * 100}%`;
                if (Number.isFinite(r.lo)) { const w = el('i', { class: 'whisk' }, track); w.style.left = `${r.lo / max * 100}%`; w.style.width = `${(Math.min(r.hi, max) - r.lo) / max * 100}%`; }
            }
            el('span', { class: 'hbar-value' }, row, r.text);
        }
    }
    const rateRow = (label, r, what = 'days') => ({ label, ...r, text: r.n ? pc(r.p) : '–', tip: r.n ? `${label}: ${r.k} of ${r.n} ${what} (${pc(r.p)}). ${range(r)}` : `${label}: no data` });
    // Columns. items: { label, value, tip, on }. Labels are thinned with every.
    function columns(c, items, every = 1, h = 96) {
        const max = Math.max(1e-9, ...items.map(x => x.value || 0));
        const box = el('div', { class: 'dd-cols' }, c);
        box.style.height = `${h}px`;
        for (const x of items) {
            const col = el('div', { class: 'dd-col', 'data-tip': x.tip }, box);
            const bar = el('i', { class: x.on === false ? 'dim' : '' }, col);
            bar.style.height = `${(x.value || 0) / max * 100}%`;
        }
        const labels = el('div', { class: 'dd-collabels' }, c);
        items.forEach((x, i) => el('span', {}, labels, i % every === 0 ? x.label : ''));
    }
    function table(c, head, rows) {
        const wrap = el('div', { class: 'dd-table viz-months' }, c), t = el('table', {}, wrap);
        const hr = el('tr', {}, el('thead', {}, t)); head.forEach(x => el('th', {}, hr, x));
        const tb = el('tbody', {}, t);
        for (const r of rows) { const tr = el('tr', {}, tb); r.forEach(x => { const td = el('td', {}, tr, Array.isArray(x) ? null : x); if (Array.isArray(x)) badge(td, x); }); }
    }
    // Line chart. series: { pts: [[x, y]], cls, name }; guides: { y, label }; ticks: [[x, label]]; tipAt(x) -> text.
    function lines(c, { series, guides = [], ticks, x0, x1, yMax, step, h = 170, tipAt, tipStep = 1, pctAxis }) {
        const W = Math.max(240, c.clientWidth - 30), L = pctAxis ? 34 : 26, R = 10, T = 12, B = 20;
        const svg = el('svg:svg', { class: 'dd-svg', width: W, height: h, viewBox: `0 0 ${W} ${h}` }, c);
        const X = x => L + (x - x0) / Math.max(1e-9, x1 - x0) * (W - L - R), Y = y => T + (1 - y / yMax) * (h - T - B);
        const g = el('svg:g', { class: 'viz-grid' }, svg);
        for (let y = 0; y <= yMax + 1e-9; y += step) {
            el('svg:line', { x1: L, x2: W - R, y1: Y(y), y2: Y(y), class: y ? '' : 'base' }, g);
            el('svg:text', { x: L - 5, y: Y(y) + 4, 'text-anchor': 'end' }, g, pctAxis ? pc(y) : f1(y));
        }
        let lastX = -99;
        for (const [x, label] of ticks) if (X(x) - lastX > 34 && X(x) <= W - R - 8) { el('svg:text', { x: X(x), y: h - 5, 'text-anchor': 'middle' }, g, label); lastX = X(x); }
        for (const q of guides) if (q.y <= yMax) {
            el('svg:line', { x1: L, x2: W - R, y1: Y(q.y), y2: Y(q.y), class: 'dd-guide' }, svg);
            el('svg:text', { x: W - R, y: Y(q.y) - 4, 'text-anchor': 'end', class: 'dd-guide-label' }, svg, q.label);
        }
        // Names sit at the line ends; spread any that would overlap.
        const named = series.filter(s => s.name).map(s => ({ s, x: X(s.pts.at(-1)[0]), y: Y(s.pts.at(-1)[1]) - 5 })).sort((p, q) => p.y - q.y);
        named.forEach((q, i) => { if (i && q.y - named[i - 1].y < 13) q.y = named[i - 1].y + 13; });
        for (const s of series) {
            if (s.band) el('svg:path', { d: `M${s.band.map(p => `${X(p[0]).toFixed(1)},${Y(p[2]).toFixed(1)}`).join('L')}L${[...s.band].reverse().map(p => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('L')}Z`, class: 'dd-band' }, svg);
            el('svg:path', { d: `M${s.pts.map(p => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('L')}`, class: `dd-line ${s.cls ?? ''}` }, svg);
        }
        for (const { s, x, y } of named) { const right = x > W - 50; el('svg:text', { x: x + (right ? -4 : 5), y, 'text-anchor': right ? 'end' : 'start', class: `dd-name ${s.cls ?? ''}` }, svg, s.name); }
        const n = Math.max(1, Math.round((x1 - x0) / tipStep)), sw = Math.max((W - L - R) / Math.min(n, 120), 3);
        for (let px = L; px < W - R - 1; px += sw) {
            const x = x0 + (px + sw / 2 - L) / (W - L - R) * (x1 - x0), t = tipAt(x);
            if (t) el('svg:rect', { x: px, y: T, width: sw, height: h - T - B, class: 'dd-hit', 'data-tip': t }, svg);
        }
        return svg;
    }

    // ---- Plain-English findings, strongest evidence first ----
    function findings(r, o) {
        const out = [], add = (p, text, kind) => out.push({ p, text, badge: kind ? [kind, 'fact'] : verdict(p), rank: kind ? 0.15 : p });
        const cmp = o.compare.filter(c => c.p != null && c.p < 0.2).sort((x, y) => x.p - y.p)[0];
        if (cmp) add(cmp.p, `Migraine days are ${cmp.now < cmp.before ? 'down' : 'up'}${cmp.change != null ? ` ${pc(Math.abs(cmp.change))}` : ''} in your last ${cmp.L} days compared with the ${cmp.L} before: ${cmp.before} → ${cmp.now}.`);
        else if (o.compare.some(c => c.p != null)) add(null, 'Your recent migraine frequency is not clearly different from the period before it, at any window from 30 days to a year.', 'No clear change');
        const c = r.cluster;
        if (c.p != null && c.p < 0.05 && c.ratio > 1) add(c.p, `Your migraines cluster. The day after a migraine you get another ${pc(c.after.p)} of the time, against ${pc(c.clear.p)} after a clear day: ${f1(c.ratio)}× as likely.`);
        else if (c.p != null && c.p < 0.05) add(c.p, `A migraine tends to buy you a break: ${pc(c.after.p)} chance the day after one, against ${pc(c.clear.p)} after a clear day.`);
        if (r.weekdayP != null) {
            const s = ORDER.map(i => ({ i, ...r.weekday[i] })).sort((x, y) => y.p - x.p);
            if (r.weekdayP < 0.05) add(r.weekdayP, `${DAYNAMES[s[0].i]} are your worst day (${pc(s[0].p)}) and ${DAYNAMES[s[6].i]} your best (${pc(s[6].p)}).`);
            else add(null, `No real weekday pattern. ${DAYNAMES[s[0].i]} look worst (${pc(s[0].p)}), but a spread this size is what chance alone would give you.`, 'No pattern');
        }
        if (r.weekendP != null && r.weekendP < 0.05) add(r.weekendP, `${r.weekend.p > r.weekdays.p ? 'Weekends are worse' : 'Weekends are better'}: ${pc(r.weekend.p)} of weekend days against ${pc(r.weekdays.p)} of weekdays.`);
        const s = r.shots;
        if (s?.p != null) {
            if (s.p < 0.05) add(s.p, s.late.p > s.early.p ? `Your shot looks like it wears off: ${pc(s.early.p)} of days in the first two weeks, ${pc(s.late.p)} from week 4 on.` : `You do worse just after a shot (${pc(s.early.p)}) than from week 4 on (${pc(s.late.p)}).`);
            else add(null, `No clear wear-off before your next shot: ${pc(s.early.p)} of days in the first two weeks against ${pc(s.late.p)} from week 4 on.`, 'No pattern');
        }
        if (r.woke && r.woke.p < 0.05) add(r.woke.p, `Migraines you wake up with ${r.woke.avg > r.woke.other ? 'hit harder' : 'are milder'}: average ${f1(r.woke.avg)} against ${f1(r.woke.other)} for the rest.`);
        if (r.monthRP != null && r.monthRP < 0.05) add(r.monthRP, r.monthR > 0 ? 'Bad months are bad twice over: when migraines come more often, they also hurt more.' : 'Busy months hurt less per migraine: when migraines come more often, the average pain is lower.');
        if (r.mig >= 10) add(null, `Half of all your pain came from just ${pl(r.pain.halfDays, 'day')}, which is ${pc(r.pain.halfDays / r.N)} of the calendar.`, 'Fun fact');
        if (r.clearNow > 0 && r.attacks.gaps.length >= 8) {
            const beat = r.attacks.gaps.filter(g => g < r.clearNow).length / r.attacks.gaps.length;
            add(null, `Your current clear run of ${pl(r.clearNow, 'day')} is longer than ${pc(beat)} of the gaps between your attacks.`, 'Right now');
        }
        const best = Math.max(...r.hours), hoursN = r.hours.reduce((x, y) => x + y, 0);
        if (hoursN >= 15) { const i = r.hours.indexOf(best); add(null, `${hourName(i)} is your most common start hour, with ${pc(best / hoursN)} of the migraines that have a start time.`, 'Fun fact'); }
        const e = r.escalation.rose;
        if (e.k >= 5) add(null, `${pc(e.p)} of your migraines get worse after the first number you log, by ${f1(r.escalation.rise)} points on average.`, 'Fun fact');
        if (!out.length) add(null, 'Not enough migraines in these days to say anything reliable yet.', 'Too early');
        return out.sort((x, y) => x.rank - y.rank);
    }

    function draw(force) {
        if (!data || !styled) return;
        btns.forEach(([k, b]) => { b.classList.toggle('active', k === scope); b.setAttribute('aria-pressed', k === scope); });
        const a = scope === 'all' ? data.first : rangeA, b = scope === 'all' ? data.end : rangeB, key = `${scope}|${a}|${b}`;
        if (!force && key === drawn) return;
        drawn = key; showTip(null);
        const r = analyze(data, a, b), o = overall(data);
        body.replaceChildren();
        width = root.clientWidth;
        if (!r || !r.mig) { sub.textContent = !r ? scope === 'all' ? 'Needs at least 14 days of history. Keep logging.' : 'Needs at least 14 days. Pick a longer range, or All time.' : 'No migraines in these days, so there is nothing to dig into. Enjoy it.'; return; }
        sub.textContent = `${dates(r.a, r.b)} · ${pl(r.N, 'day')} · ${pl(r.mig, 'migraine day')}. Tap any bar or line for the numbers.`;

        // ---- What stands out ----
        section('What stands out', 'Strongest evidence first. The badge says how likely the pattern is to be real and not luck.');
        const list = el('ul', { class: 'dd-findings' }, card('Findings', null, true));
        for (const f of findings(r, o)) { const li = el('li', {}, list); badge(li, f.badge); el('span', {}, li, f.text); }

        // ---- Right now ----
        section('Right now');
        if (r.oddsNow?.n >= 10) {
            const isToday = r.oddsDay === data.end - 1, c = card(`Odds for ${r.b < data.first + data.known - 1 ? 'the next day' : isToday ? 'today' : 'tomorrow'}`, r.clearNow ? `After ${pl(r.clearNow, 'clear day')}, going by your own history` : 'The day after a migraine, going by your own history');
            const st = el('div', { class: 'dd-stats' }, c);
            stat(st, pc(r.oddsNow.p), 'chance of a migraine', `${range(r.oddsNow)}`);
            stat(st, pc(r.oddsNow.week.p), 'at least one in 7 days', `from ${r.oddsNow.week.n} similar days`);
            foot(c, `Your everyday average is ${pc(r.base.p)}. This only knows your timing, not sleep, weather or stress.`);
        }
        if (o.project) {
            const q = o.project, c = card('On pace for', 'Your last 90 days carried forward, with an 80% range');
            const st = el('div', { class: 'dd-stats' }, c);
            for (const [x, name] of [[q.month, `migraine days in ${MONTHS[q.m]}`], [q.year, `migraine days in ${q.y}`]])
                stat(st, `${Math.round(x.mid)}`, name, x.left ? `${x.so} so far, likely ${x.lo}–${x.hi}` : 'final');
        }
        if (o.compare.length) {
            const c = card('Real change or chance?', 'Your latest days against the same number of days before them', true);
            table(c, ['Window', 'Before', 'Now', 'Change', 'Verdict'], o.compare.map(x => [`${x.L} days`, `${x.before}`, `${x.now}`, x.change == null ? '–' : `${x.change > 0 ? '▲' : x.change < 0 ? '▼' : ''} ${pc(Math.abs(x.change))}`, verdict(x.p)]));
            foot(c, `Migraine days in each window. Always uses your full history. The test allows for migraines arriving in clusters. ${o.compare.filter(x => x.p != null).map(x => `${x.L}d: ${pText(x.p)}`).join(' · ')}`);
        }

        // ---- Attacks & streaks ----
        section('Attacks and gaps', 'An attack is a run of back-to-back migraine days.');
        {
            const t = r.attacks, c = card('Attack length');
            const st = el('div', { class: 'dd-stats' }, c);
            stat(st, `${t.n}`, 'attacks'); stat(st, f1(t.avgLen), 'days on average');
            const top = Math.min(10, Math.max(5, ...t.list.map(x => x.len)));
            columns(c, Array.from({ length: top }, (_, i) => { const n = t.list.filter(x => i + 1 === top ? x.len >= top : x.len === i + 1).length, lab = `${i + 1}${i + 1 === top && top === 10 ? '+' : ''}`; return { label: lab, value: n, tip: `${lab} ${i ? 'days' : 'day'}: ${pl(n, 'attack')} (${pc(n / t.n)})` }; }));
            foot(c, 'Days per attack');
        }
        if (r.attacks.gaps.length) {
            const t = r.attacks, c = card('Clear gaps between attacks');
            const st = el('div', { class: 'dd-stats' }, c);
            stat(st, f1(t.medianGap), 'days, typical gap'); stat(st, f1(t.p90Gap), 'days, 1 in 10 beat this');
            const bins = [[1, 1], [2, 2], [3, 3], [4, 5], [6, 7], [8, 10], [11, 14], [15, 21], [22, 1e9]];
            columns(c, bins.map(([x, y]) => { const n = t.gaps.filter(g => g >= x && g <= y).length, lab = y > 1e6 ? `${x}+` : x === y ? `${x}` : `${x}–${y}`; return { label: lab, value: n, tip: `${lab} clear days: ${pl(n, 'gap')} (${pc(n / t.gaps.length)})` }; }));
            foot(c, 'Clear days in a row');
        }
        {
            const c = card('Does a clear run protect you?', 'Chance of a migraine on a day, by how long you had been clear', true);
            hbars(c, r.odds.map(x => ({ ...rateRow(x.label, x), on: x === r.oddsNow })));
            foot(c, 'The bright bar is where you are now. Thin lines are 95% ranges.');
        }

        // ---- Timing ----
        section('Timing');
        {
            const c = card('Weekdays', 'Share of days with a migraine');
            hbars(c, ORDER.map(i => rateRow(WEEKDAYS[i], r.weekday[i])));
            if (r.weekdayP != null) { const p = foot(c, `Weekend ${pc(r.weekend.p)}, weekdays ${pc(r.weekdays.p)}. Weekday differences: `); badge(p, verdict(r.weekdayP)); p.append(` ${pText(r.weekdayP)}`); }
        }
        if (r.hours.some(Boolean)) {
            const c = card('Start hour', 'Migraines with a logged start time'), n = r.hours.reduce((x, y) => x + y, 0);
            columns(c, r.hours.map((k, i) => ({ label: hourName(i), value: k, tip: `${hourName(i)}: ${pl(k, 'migraine')} (${pc(k / n)})` })), 6, 120);
            foot(c, `${pl(n, 'migraine')} with a time. Ones you woke up with are left out.`);
        }
        const heatMax = Math.max(...r.heat.flat());
        if (heatMax > 0) {
            const c = card('Weekday × time of day', 'Number of migraines, by when they started');
            const g = el('div', { class: 'dd-heat' }, c);
            el('span', {}, g); START_BLOCKS.forEach(b => el('span', { class: 'h' }, g, b === 'Morning' ? 'Morn' : b === 'Afternoon' ? 'Aft' : b === 'Evening' ? 'Eve' : b));
            for (const i of ORDER) {
                el('span', { class: 'l' }, g, WEEKDAYS[i]);
                r.heat[i].forEach((k, j) => { const cell = el('b', { class: k / heatMax > 0.55 ? 'hot' : k ? '' : 'zero', 'data-tip': `${DAYNAMES[i]} ${BLOCK_WORDS[j]}: ${pl(k, 'migraine')}` }, g, `${k || ''}`); cell.style.setProperty('--p', `${Math.round(k / heatMax * 100)}%`); });
            }
        }
        if (r.N >= 300) {
            const c = card('Seasons', 'Share of days with a migraine, by calendar month');
            hbars(c, r.monthOfYear.map((x, i) => rateRow(MONTHS[i], x)));
            foot(c, r.N < 730 ? 'Under two years of data, so a single rough month can look like a season.' : `Based on ${f1(r.N / 365.25)} years.`);
        }
        if (r.rhythm) {
            const c = card('Hidden rhythm', 'How much a migraine today says about a migraine N days later'), q = r.rhythm;
            const m = Math.max(...q.ac.map(Math.abs), q.band);
            const box = el('div', { class: 'dd-acf' }, c);
            q.ac.forEach((x, i) => { const col = el('div', { class: 'dd-col', 'data-tip': `${pl(i + 1, 'day')} later: correlation ${x.toFixed(2)} (${Math.abs(x) > q.band ? 'outside' : 'inside'} the noise band)` }, box), bar = el('i', { class: Math.abs(x) > q.band ? '' : 'dim' }, col); bar.style.height = `${Math.abs(x) / m * 50}%`; bar.style[x >= 0 ? 'bottom' : 'top'] = '50%'; });
            const lab = el('div', { class: 'dd-collabels' }, c); q.ac.forEach((_, i) => el('span', {}, lab, (i + 1) % 7 === 0 ? `${i + 1}` : ''));
            foot(c, q.peak ? `Strongest repeat: about every ${q.peak} days. With 35 lags checked, one or two can stick out by luck.` : 'No repeating cycle stands out. Faded bars are within noise.');
        }

        // ---- Pain ----
        section('Pain');
        {
            const q = r.pain, c = card('Pain distribution', 'Peak pain on migraine days');
            const st = el('div', { class: 'dd-stats three' }, c);
            stat(st, f1(q.median), 'median'); stat(st, f1(q.p90), '90th percentile'); stat(st, `±${f1(q.sd)}`, 'typical spread');
            columns(c, Array.from({ length: 19 }, (_, i) => { const x = 1 + i / 2, k = q.hist.get(x) ?? 0; return { label: f1(x), value: k, tip: `Pain ${f1(x)}: ${pl(k, 'day')} (${pc(k / r.mig)})` }; }), 2);
            foot(c, `${Math.round(q.total).toLocaleString('en-US')} total pain points logged. Half of them came from ${pl(q.halfDays, 'day')}.`);
        }
        if (r.escalation.rose.n) {
            const q = r.escalation, c = card('Where it starts, where it ends', 'First number logged against the peak that day');
            table(c, ['Starts', 'Ends mild', 'Moderate', 'Severe'], q.from.filter(x => x.n).map(x => [`${x.label} (${x.n})`, ...x.to.map((k, i) => i < q.from.indexOf(x) ? '–' : pc(k / x.n))]));
            foot(c, q.rose.k ? `${q.rose.k} of ${q.rose.n} got worse, by ${f1(q.rise)} points on average.` : 'None have a second, higher number logged.');
        }
        {
            const c = card('Pain by start time', 'Average peak pain');
            hbars(c, r.blocks.map(x => ({ label: x.label, p: x.avg, lo: x.n >= 5 ? Math.max(0, x.avg - 1.96 * x.se) : NaN, hi: x.avg + 1.96 * x.se, text: x.n ? `${f1(x.avg)}` : '–', tip: x.n ? `${x.label}: average ${f1(x.avg)} over ${pl(x.n, 'migraine')}` : `${x.label}: none logged` })), 10);
            foot(c, 'Scale runs 0 to 10.');
        }
        if (r.monthR != null) {
            const c = card('Do busy months hurt more?', 'One dot per full month', true), W = Math.max(240, c.clientWidth - 30), h = 200, L = 30, B = 32, T = 10;
            const xm = Math.max(1, Math.ceil(Math.max(...r.monthScatter.map(m => m.x)))), ym = Math.min(10, Math.ceil(Math.max(...r.monthScatter.map(m => m.avg))) + 1);
            const svg = el('svg:svg', { class: 'dd-svg', width: W, height: h }, c), X = x => L + x / xm * (W - L - 12), Y = y => T + (1 - y / ym) * (h - T - B), g = el('svg:g', { class: 'viz-grid' }, svg);
            for (let y = 0; y <= ym; y += 2) { el('svg:line', { x1: L, x2: W - 12, y1: Y(y), y2: Y(y), class: y ? '' : 'base' }, g); el('svg:text', { x: L - 5, y: Y(y) + 4, 'text-anchor': 'end' }, g, y); }
            for (let x = 0; x <= xm; x++) el('svg:text', { x: X(x), y: h - 18, 'text-anchor': 'middle' }, g, x);
            el('svg:text', { x: W - 12, y: h - 4, 'text-anchor': 'end' }, g, 'Migraine days per week →'); el('svg:text', { x: L + 4, y: T + 10 }, g, '↑ Average pain');
            for (const m of r.monthScatter) el('svg:circle', { cx: X(m.x), cy: Y(m.avg), r: 5, class: 'dd-dot', 'data-tip': `${MONTHS[m.m]} ${m.y}: ${pl(m.mig, 'migraine day')}, average pain ${f1(m.avg)}` }, svg);
            const p = foot(c, `Correlation ${r.monthR.toFixed(2)} over ${r.monthScatter.length} months. `); badge(p, verdict(r.monthRP));
        }

        // ---- Long view ----
        section('The long view');
        const years = o.years;
        if (r.roll) {
            const q = r.roll, c = card('Rolling 30-day count', 'Migraine days in the 30 days ending on each date', true), top = Math.max(16, ...q.mig), x1 = q.start + q.mig.length - 1;
            const ticks = r.months.map(m => [Date.UTC(m.y, m.m, 1) / 86400000, r.N > 500 ? (m.m % 6 === 0 ? `${MONTHS[m.m]} ’${String(m.y).slice(2)}` : null) : MONTHS[m.m]]).filter(t => t[1] && t[0] >= q.start);
            lines(c, { series: [{ pts: q.mig.map((y, i) => [q.start + i, y]) }], guides: [{ y: 15, label: '15 days' }], ticks, x0: q.start, x1, yMax: Math.ceil(top / 5) * 5, step: 5, tipAt: x => { const i = Math.max(0, Math.min(q.mig.length - 1, Math.round(x - q.start))); return `30 days to ${date(q.start + i)}: ${pl(q.mig[i], 'migraine day')}`; } });
            foot(c, `Now ${q.mig.at(-1)} · low ${Math.min(...q.mig)} · high ${Math.max(...q.mig)}. Doctors use 15 or more headache days a month, for over 3 months, as part of how they define chronic migraine.`);
        }
        if (years.length > 1) {
            const c = card('Year race', 'Running total of migraine days, all years', true), max = Math.max(...years.map(y => y.mig)), step = max > 150 ? 50 : max > 60 ? 25 : 10, cur = years.at(-1);
            lines(c, {
                series: years.map(y => ({ pts: y.cum.map((k, i) => [y.from - y.start + i, k]), cls: y === cur ? '' : 'old', name: `${y.y}` })), x0: 0, x1: 365, yMax: Math.ceil((max + 1) / step) * step, step, h: 220,
                ticks: MONTHS.map((m, i) => [Date.UTC(2025, i, 1) / 86400000 - Date.UTC(2025, 0, 1) / 86400000, m]),
                tipAt: x => { const i = Math.round(x), t = years.map(y => [y.y, y.cum[i - (y.from - y.start)]]).filter(z => z[1] != null); return t.length ? `By ${date(Date.UTC(2025, 0, 1) / 86400000 + Math.min(i, 364), false)}: ${t.map(z => `${z[0]}: ${z[1]}`).join(' · ')}` : null; },
            });
            if (years[0].from > years[0].start) foot(c, `${years[0].y} starts from ${date(years[0].from, false)}, when your journal begins, so its line runs low.`);
        }
        {
            const c = card('Year by year', 'All years', true);
            table(c, ['Year', 'Days', 'Per week', 'Avg pain', 'Severe', 'Pills'], [...years].reverse().map(y => [`${y.y}${y.days < 365 ? '*' : ''}`, `${y.mig}`, f1(y.mig / y.days * 7), y.mig ? f1(y.pain / y.mig) : '–', `${y.severe}`, `${y.meds}`]));
            if (years.some(y => y.days < 365)) foot(c, '* part of a year. Use Per week to compare.');
        }

        // ---- Shots ----
        if (r.shots) {
            section('Preventive shots', 'These show what happened alongside each shot. They can’t prove the shot caused it.');
            const q = r.shots, cyc = q.cycle.map((x, i) => ({ ...x, i })).filter(x => x.own >= 3);
            if (cyc.length > 7) {
                const c = card('Through the shot cycle', 'Chance of a migraine by days since your last shot, smoothed over 5 days', true), hi = Math.min(1, Math.ceil(Math.max(...cyc.map(x => x.hi)) * 5) / 5);
                lines(c, { series: [{ pts: cyc.map(x => [x.i, x.p]), band: cyc.map(x => [x.i, x.lo, x.hi]) }], guides: [], x0: 0, x1: cyc.at(-1).i, yMax: hi, step: hi > .5 ? .2 : .1, pctAxis: true, ticks: [0, 7, 14, 21, 28, 35, 41].map(x => [x, x ? `Day ${x}` : 'Shot']), tipAt: x => { const z = cyc.find(k => k.i === Math.round(x)); return z ? `Day ${z.i}: ${pc(z.p)} chance. ${range(z)}` : null; } });
                const p = foot(c, `First two weeks ${pc(q.early.p)}, week 4 on ${pc(q.late.p)}. Shaded: 95% range. `); if (q.p != null) badge(p, verdict(q.p));
            }
            if (q.card.length) {
                const xs = q.card.slice(-24), avg = q.card.reduce((s, x) => s + x.k, 0) / q.card.length, c = card('Shot report card', 'Migraine days in the 28 days after each shot');
                columns(c, xs.map(x => ({ label: x.label.match(/\d+(?=\D*$)/)?.[0] ?? '', value: x.k, on: x.k <= avg, tip: `${x.label}, ${date(x.d)}: ${pl(x.k, 'migraine day')}, ${x.severe} severe` })), xs.length > 12 ? 3 : 1, 120);
                const best = q.card.reduce((x, y) => y.k < x.k ? y : x);
                foot(c, `Average ${f1(avg)}. Bright bars beat it or match it. Best: ${best.label} with ${best.k}.${q.card.length > 24 ? ' Showing the latest 24.' : ''}`);
            }
            if (q.drugs.length > 1) {
                const c = card('By treatment', 'Share of days with a migraine');
                hbars(c, q.drugs.map(x => { const w = rateRow(x.name, x); return { ...w, tip: `${w.tip}${x.k ? `. Average pain ${f1(x.pain / x.k)}` : ''}` }; }));
                foot(c, 'A day belongs to the last shot you had, for up to 5 weeks.');
            }
        }

        // ---- Pills ----
        if (r.meds.length) {
            section('Pills');
            if (r.roll) {
                const q = r.roll, c = card('Rolling 30-day pill days', 'Days with any pill, in the 30 days ending on each date', true), top = Math.max(16, ...q.pills), x1 = q.start + q.pills.length - 1;
                const ticks = r.months.map(m => [Date.UTC(m.y, m.m, 1) / 86400000, r.N > 500 ? (m.m % 6 === 0 ? `${MONTHS[m.m]} ’${String(m.y).slice(2)}` : null) : MONTHS[m.m]]).filter(t => t[1] && t[0] >= q.start);
                lines(c, { series: [{ pts: q.pills.map((y, i) => [q.start + i, y]) }], guides: [{ y: 10, label: '10 days' }, { y: 15, label: '15 days' }], ticks, x0: q.start, x1, yMax: Math.ceil(top / 5) * 5, step: 5, tipAt: x => { const i = Math.max(0, Math.min(q.pills.length - 1, Math.round(x - q.start))); return `30 days to ${date(q.start + i)}: ${pl(q.pills[i], 'pill day')}`; } });
                foot(c, `Now ${q.pills.at(-1)} · high ${Math.max(...q.pills)}. Rebound headaches become a concern when, for over 3 months, you take Excedrin or triptans on 10+ days a month, or plain ibuprofen or Tylenol on 15+. Worth raising with your doctor if you sit above a line.`);
            }
            const c = card('When you reach for a pill', 'Share of migraine days with a pill, by peak pain');
            hbars(c, r.treat.map(x => rateRow(x.label, x, 'migraine days')), 1);
            const m = card('By medication');
            table(m, ['', 'Doses', 'Days', 'Avg pain', 'Next day'], r.meds.map(x => [x.name, `${x.doses}`, `${x.days}`, f1(x.avg), x.next.n ? pc(x.next.p) : '–']));
            foot(m, `Next day: how often a migraine followed the day after. With any pill ${pc(r.nextTreated.p)}, without ${pc(r.nextUntreated.p)}. Worse attacks get more pills, so this isn’t a fair test of which works best.`);
        }

        // ---- Records ----
        section('Record book');
        {
            const c = card('Highs and lows', null, true), q = r.records, box = el('dl', { class: 'dd-records' }, c);
            const add = (k, v, when) => { const x = el('div', {}, box); el('dt', {}, x, k); el('dd', {}, x, v); el('small', {}, x, when); };
            const month = m => `${MONTHS[m.m]} ${m.y}`;
            const free = r.attacks.list.length > 1 ? r.attacks.list.slice(1).reduce((best, x, i) => { const g = x.from - r.attacks.list[i].to - 1; return g > best.g ? { g, a: r.attacks.list[i].to + 1, b: x.from - 1 } : best; }, { g: 0 }) : { g: 0 };
            if (free.g) add('Longest gap between attacks', pl(free.g, 'day'), dates(free.a, free.b));
            add('Longest attack', pl(q.longestAttack.len, 'day'), dates(q.longestAttack.from, q.longestAttack.to));
            add('Most painful attack', `${f1(q.heaviest.pain)} points`, dates(q.heaviest.from, q.heaviest.to));
            if (q.severeFree.len) add('Longest without a severe one', pl(q.severeFree.len, 'day'), dates(q.severeFree.from, q.severeFree.to));
            if (q.worst7) add('Worst 7 days', `${f1(q.worst7.value)} points`, dates(q.worst7.from, q.worst7.to));
            if (q.best30) { add('Best 30 days', pl(q.best30.value, 'migraine day'), dates(q.best30.from, q.best30.to)); add('Worst 30 days', pl(q.worst30.value, 'migraine day'), dates(q.worst30.from, q.worst30.to)); }
            if (q.bestMonth) { add('Best month', pl(q.bestMonth.mig, 'migraine day'), month(q.bestMonth)); add('Worst month', pl(q.worstMonth.mig, 'migraine day'), month(q.worstMonth)); }
            foot(c, 'Pain points are each day’s peak pain added up. Months are full months only.');
        }
        for (const s of body.querySelectorAll('.dd-section')) if (!s.querySelector('.viz-box')) s.remove(); // nothing to show yet
        el('p', { class: 'dd-fine' }, body, 'How to read this: with this many patterns checked, expect the odd “Likely real” to be luck. Trust “Very likely real”, and patterns that still hold months later. Percent ranges use the Wilson 95% interval.');
    }

    const later = () => { clearTimeout(timer); timer = setTimeout(() => draw(false), 250); };
    const ro = new ResizeObserver(() => { if (data && Math.abs(root.clientWidth - width) > 4) { drawn = ''; later(); } });
    ro.observe(root);
    return {
        // Called on every pan step, so the heavy part waits until the graph settles.
        setRange(d, a, b) {
            if (d !== data) drawn = '';
            data = d; rangeA = a; rangeB = b;
            later();
        },
        dispose() { gone = true; clearTimeout(timer); ro.disconnect(); },
    };
}
