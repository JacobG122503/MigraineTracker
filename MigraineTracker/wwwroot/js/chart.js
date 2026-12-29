// Migraine history. Every view is panels stacked on one shared time axis.
// Activity view (metric 'activity', the default): how often migraines happen. Panel 1 is a smooth trend of
// migraine days per week (every day counts, so fewer migraines pulls it down) with a tick under it per
// migraine day; panel 2 is the same severity-stacked bars as the pain view.
// Both view (metric 'both'): the activity trend above the pain trend.
// Pain view (metric 'pain'):
//  1. Pain on migraine days: a dot per migraine day, a smooth trend of pain on migraine days only
//     (pain-free days don't drag it down), a band vs the slower 2-month trend (green better, red worse)
//     and a dashed line at the range's average pain on migraine days.
//  2. How often: migraine days per week (zoomed in) or month, stacked mild / moderate / severe.
// Below the chart: stats, patterns and a month table for the same range.
// Pills view (metric 'pills'): the same layout for pill usage. Panel 1 shows pills taken each day and a
// smooth average of pills per day (every day counts, so fewer pills pulls it down); panel 2 shows pills
// per week / month.
// Pinch / drag (touch) or wheel / drag (mouse) to zoom and pan; tap or hover for details.

import { mountInsights } from './insights.js';

const NS = 'http://www.w3.org/2000/svg';
const DAY = 86400000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LETTERS = 'JFMAMJJASOND';
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const RANGES = [['1W', 7], ['1M', 30], ['3M', 91], ['6M', 182], ['1Y', 365], ['2Y', 730], ['3Y', 1095], ['All', 0]];
const MIN_SPAN = 7;
const FAST = 4;      // trend: Gaussian smoothing, sigma in days
const SLOW = 20;     // comparison trend (~2 months wide)
const SEVERE = 6;
const MODERATE = 4;
const PILL_FAST = 7; // pill trend: wider, since daily pill counts are spiky
const PILL_SLOW = 30;
const PILL_BARS_PPD = 2; // below this many px per day, pills view drops the daily columns and fits the trend
const ACT_FAST = 10; // activity trend: migraine days per week
const ACT_SLOW = 20; // effective window is about 3.5 sigma: ~5 weeks vs ~10 weeks
const ACT_TICKS_PPD = 1.5; // below this many px per day, the per-migraine ticks are dropped
const METRICS = ['activity', 'pain', 'both', 'pills'];
const HEAVY = 3;     // pills in one day that count as a heavy pill day

const utc = d => new Date(d * DAY);
const short = d => { const t = utc(d); return `${t.getUTCMonth() + 1}/${t.getUTCDate()}`; };
const long = d => { const t = utc(d); return `${WEEKDAYS[t.getUTCDay()]}, ${MONTHS[t.getUTCMonth()]} ${t.getUTCDate()}, ${t.getUTCFullYear()}`; };
const mid = d => { const t = utc(d); return `${MONTHS[t.getUTCMonth()]} ${t.getUTCDate()}`; };
const fmt = v => (Math.round(v * 10) / 10).toString();
const pct = (a, b) => b ? `${Math.round(100 * a / b)}%` : '–';
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const todayUnix = () => { const n = new Date(); return Math.round(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) / DAY); };
const monthStart = d => { const t = utc(d); return Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1) / DAY; };
const nextMonth = d => { const t = utc(d); return Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 1) / DAY; };

function h(tag, attrs = {}, parent, text) {
    const e = tag.startsWith('svg:') ? document.createElementNS(NS, tag.slice(4)) : document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    parent?.appendChild(e);
    return e;
}

// Centred Gaussian average of pain over migraine days only. Where there are too few migraine days
// nearby to say anything, the result is NaN and the line breaks.
function smoothSeverity(src, out, sigma) {
    const r = Math.ceil(sigma * 3), w = [];
    for (let k = -r; k <= r; k++) w.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
    for (let i = 0; i < src.length; i++) {
        let sum = 0, wsum = 0;
        for (let k = -r; k <= r; k++) {
            const j = i + k;
            if (j < 0 || j >= src.length || !(src[j] > 0)) continue;
            sum += src[j] * w[k + r]; wsum += w[k + r];
        }
        out[i] = wsum >= 0.5 ? sum / wsum : NaN;
    }
}

// Centred Gaussian average over every day (zeros included): pills per day, migraine days per week.
function smoothMean(src, out, sigma) {
    const r = Math.ceil(sigma * 3), w = [];
    for (let k = -r; k <= r; k++) w.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
    for (let i = 0; i < src.length; i++) {
        let sum = 0, wsum = 0;
        for (let k = -r; k <= r; k++) {
            const j = i + k;
            if (j < 0 || j >= src.length) continue;
            sum += src[j] * w[k + r]; wsum += w[k + r];
        }
        out[i] = sum / wsum;
    }
}

function prepare(payload) {
    const today = todayUnix();
    const byDay = new Map();
    for (const d of payload.days) {
        const cur = byDay.get(d.d);
        if (!cur) byDay.set(d.d, { v: d.v ?? 0, k: d.k, t: [d.t], meds: d.meds, w: d.w, hr: d.hr, s: d.s, names: d.names ?? [] });
        else {
            cur.v = Math.max(cur.v, d.v ?? 0); cur.t.push(d.t); cur.meds += d.meds;
            cur.w ||= d.w; cur.hr ??= d.hr; cur.s ??= d.s; cur.names = [...cur.names, ...(d.names ?? [])];
            if (d.k === 'Migraine') cur.k = d.k;
        }
    }
    const first = byDay.size ? Math.min(...byDay.keys()) : today - 30;
    const end = today + 1;                               // exclusive; today is the last day shown
    const n = end - first;
    const v = new Float64Array(n), f = new Float64Array(n), s = new Float64Array(n);
    for (let i = 0; i < n; i++) v[i] = byDay.get(first + i)?.v ?? 0;
    smoothSeverity(v, f, FAST);
    smoothSeverity(v, s, SLOW);
    const m = new Float64Array(n), mf = new Float64Array(n), ms = new Float64Array(n);
    for (let i = 0; i < n; i++) m[i] = byDay.get(first + i)?.meds ?? 0;
    smoothMean(m, mf, PILL_FAST);
    smoothMean(m, ms, PILL_SLOW);
    const hit = v.map(x => x > 0 ? 7 : 0), af = new Float64Array(n), as = new Float64Array(n); // 7: per day -> per week
    // Until something is logged today, today is unknown rather than migraine-free: carry yesterday's trend forward.
    const known = n > 1 && !(v[n - 1] > 0) && (byDay.get(today)?.k ?? 'None') === 'None' ? n - 1 : n;
    smoothMean(hit.subarray(0, known), af, ACT_FAST);
    smoothMean(hit.subarray(0, known), as, ACT_SLOW);
    if (known < n) { af[n - 1] = af[n - 2]; as[n - 1] = as[n - 2]; }
    const shots = payload.markers.map(m => ({ d: m.d + 1, label: m.label })).sort((x, y) => x.d - y.d);
    return { byDay, first, end, v, f, s, m, mf, ms, af, as, shots, known };
}

/** Everything the stat panels show, for days a..b inclusive. */
function summarize(data, a, b) {
    const r = {
        days: 0, mig: 0, sum: 0, migSum: 0, severe: 0, meds: 0, worst: 0, worstDay: null,
        moderate: 0, streak: 0, streakFrom: null, streakTo: null,
        woke: 0, longestFree: 0, freeFrom: null, freeTo: null,
        pillDays: 0, heavy: 0, maxPills: 0, maxPillsDay: null, migMeds: 0, migTreated: 0,
        longestPillFree: 0, pillFreeFrom: null, pillFreeTo: null,
        weekday: Array.from({ length: 7 }, () => ({ n: 0, mig: 0, meds: 0 })),
        tod: { Woke: 0, Morning: 0, Afternoon: 0, Evening: 0, Night: 0 },
        cycle: Array.from({ length: 4 }, () => ({ n: 0, mig: 0, sum: 0, meds: 0 })),
        byPain: { 'No pain': { n: 0, meds: 0 }, 'Mild': { n: 0, meds: 0 }, 'Moderate': { n: 0, meds: 0 }, 'Severe': { n: 0, meds: 0 } },
        months: [],
    };
    let hitRun = 0, run = 0, runStart = null, shotIdx = -1, pillRun = 0, pillRunStart = null;
    let month = null;
    for (let d = a; d <= b; d++) {
        const i = d - data.first;
        if (i < 0 || i >= data.v.length) continue;
        const v = data.v[i], info = data.byDay.get(d), wd = utc(d).getUTCDay();
        const meds = info?.meds ?? 0;
        r.days++; r.sum += v; r.meds += meds;
        r.weekday[wd].n++; r.weekday[wd].meds += meds;
        const lvl = r.byPain[v >= SEVERE ? 'Severe' : v >= MODERATE ? 'Moderate' : v > 0 ? 'Mild' : 'No pain'];
        lvl.n++; lvl.meds += meds;
        if (meds > 0) {
            r.pillDays++;
            if (meds >= HEAVY) r.heavy++;
            if (meds > r.maxPills) { r.maxPills = meds; r.maxPillsDay = d; }
            pillRun = 0;
        } else {
            if (pillRun === 0) pillRunStart = d;
            pillRun++;
            if (pillRun > r.longestPillFree) { r.longestPillFree = pillRun; r.pillFreeFrom = pillRunStart; r.pillFreeTo = d; }
        }
        while (shotIdx + 1 < data.shots.length && data.shots[shotIdx + 1].d <= d) shotIdx++;
        const cyc = shotIdx >= 0 ? r.cycle[Math.min(3, Math.floor((d - data.shots[shotIdx].d) / 7))] : null;
        if (cyc) { cyc.n++; cyc.sum += v; cyc.meds += meds; }

        const ms = monthStart(d);
        if (!month || month.start !== ms) { month = { start: ms, days: 0, mig: 0, migSum: 0, meds: 0, worst: 0, pillDays: 0, maxPills: 0 }; r.months.push(month); }
        month.days++; month.meds += meds;
        if (meds > 0) { month.pillDays++; month.maxPills = Math.max(month.maxPills, meds); }

        if (v > 0) {
            r.mig++; r.migSum += v; month.mig++; month.migSum += v;
            r.migMeds += meds; if (meds > 0) r.migTreated++;
            month.worst = Math.max(month.worst, v);
            r.weekday[wd].mig++;
            if (cyc) cyc.mig++;
            if (v >= SEVERE) r.severe++;
            if (v >= MODERATE) r.moderate++;
            hitRun++;
            if (hitRun > r.streak) { r.streak = hitRun; r.streakFrom = d - hitRun + 1; r.streakTo = d; }
            if (v > r.worst) { r.worst = v; r.worstDay = d; }
            if (info?.w) { r.woke++; r.tod.Woke++; }
            else if (info?.hr != null) {
                const hr = info.hr;
                r.tod[hr >= 5 && hr < 12 ? 'Morning' : hr >= 12 && hr < 17 ? 'Afternoon' : hr >= 17 && hr < 21 ? 'Evening' : 'Night']++;
            }
            run = 0;
        } else {
            hitRun = 0;
            if (run === 0) runStart = d;
            run++;
            if (run > r.longestFree) { r.longestFree = run; r.freeFrom = runStart; r.freeTo = d; }
        }
    }
    return r;
}

export function mount(root, payload, initialMetric = 'activity') {
    const validMetric = m => METRICS.includes(m) ? m : 'activity';
    let metric = validMetric(initialMetric);
    root.replaceChildren();
    const ranges = h('div', { class: 'viz-ranges', role: 'group', 'aria-label': 'Time range' }, root);
    const span = h('div', { class: 'viz-span' }, root);

    const card = h('div', { class: 'viz-card' }, root);
    const modes = h('div', { class: 'viz-mode', role: 'group', 'aria-label': 'Chart style' }, card);
    let mode = 'trend';
    try { mode = localStorage.getItem('mt.chartMode') === 'scatter' ? 'scatter' : 'trend'; } catch { }
    const modeBtns = [['trend', 'Trend'], ['scatter', 'Scatter']].map(([m, label]) => {
        const b = h('button', { type: 'button', 'data-mode': m }, modes, label);
        b.addEventListener('click', () => {
            mode = m;
            try { localStorage.setItem('mt.chartMode', m); } catch { }
            schedule();
        });
        return b;
    });
    const legend = h('div', { class: 'viz-legend' }, card);
    const key = (cls, label) => { const s = h('span', {}, legend); h('i', { class: cls }, s); s.append(label); };
    function renderLegend() {
        legend.replaceChildren();
        if (metric === 'pills') {
            if (mode === 'trend') {
                key('key-line', 'Pills per day (trend)');
                if (ppd() >= PILL_BARS_PPD) key('key-bar', 'Pills that day');
                key('key-dash', 'Range average');
                key('key-good', 'Fewer than 2-month trend'); key('key-bad', 'More');
            } else {
                key('key-dotline', 'Pill day'); key('key-dash', 'Range average');
            }
            key('key-shot', 'Preventive shot');
            key('key-pill', 'Pills per week / month');
            return;
        }
        if (metric === 'activity' || metric === 'both') {
            key('key-line', 'Trend');
            if (metric === 'both') key('key-dot', 'Migraine day');
            key('key-dash', 'Range average');
            key('key-good', 'Better than 2-month trend'); key('key-bad', 'Worse');
        } else if (mode === 'trend') {
            key('key-line', 'Pain trend'); key('key-dot', 'Migraine day'); key('key-dash', 'Range average');
            key('key-good', 'Better than 2-month trend'); key('key-bad', 'Worse');
        } else {
            key('key-dotline', 'Migraine day'); key('key-dash', 'Range average');
        }
        key('key-shot', 'Preventive shot');
        if (metric === 'both' && ppd() < ACT_TICKS_PPD) return; // nothing colored by severity on screen
        key('key-mild', 'Mild (<4)'); key('key-mod', 'Moderate (4–5.5)'); key('key-sev', 'Severe (6+)');
    }
    const plot = h('div', { class: 'viz-plot' }, card);
    const svg = h('svg:svg', { class: 'viz-svg', role: 'img', 'aria-label': 'Migraine pain trend chart' }, plot);
    const tip = h('div', { class: 'viz-tip', hidden: '' }, plot);
    h('div', { class: 'viz-hint' }, card, 'Pinch or drag to zoom and scroll · tap a day for details');

    const tiles = h('div', { class: 'viz-stats' }, root);
    const patterns = h('div', { class: 'viz-patterns' }, root);
    const monthsBox = h('div', { class: 'viz-months' }, root);
    const insights = mountInsights(h('div', { class: 'dd' }, root));

    const clipId = `viz-clip-${Math.random().toString(36).slice(2)}`;
    let data = prepare(payload);
    let x0 = data.end - 30, x1 = data.end;
    let W = 300, H = 280, activeRange = 30, tipDay = null, raf = 0, statsKey = '';
    const M = { top: 54, right: 8, bottom: 10, left: 28 };

    const btns = RANGES.map(([label, days]) => {
        const b = h('button', { type: 'button', 'data-days': days }, ranges, label);
        b.addEventListener('click', () => setRange(days));
        return b;
    });

    const plotW = () => W - M.left - M.right;
    const ppd = () => plotW() / (x1 - x0);
    const sx = d => M.left + (d - x0) * ppd();
    // Panel geometry, set in render(): the trend panel being drawn [sevTop, sevBot], bar panel [frqTop, frqBot].
    let yMax = 10, sevTop = 0, sevBot = 0, frqTop = 0, frqBot = 0, buckets = [];
    const sy = v => sevTop + (1 - v / yMax) * (sevBot - sevTop);
    const fullSpan = () => Math.max(MIN_SPAN, data.end - data.first);

    function clamp() {
        const s = Math.min(Math.max(x1 - x0, MIN_SPAN), fullSpan());
        if (x0 < data.first) x0 = data.first;
        x1 = x0 + s;
        if (x1 > data.end) { x1 = data.end; x0 = x1 - s; }
    }

    function setRange(days) {
        activeRange = days;
        x1 = data.end;
        x0 = days === 0 ? Math.min(data.first, x1 - MIN_SPAN) : x1 - days;
        clamp();
        tipDay = null;
        schedule();
    }

    function schedule() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(); }); }

    // Catmull-Rom through day centres within one unbroken run [lo, hi], as cubic Bézier segments.
    function curve(arr, from, to, lo, hi, moveTo = true) {
        const pt = i => { const k = Math.max(lo, Math.min(hi, i)); return [sx(data.first + k + 0.5), sy(arr[k])]; };
        const step = to >= from ? 1 : -1;
        const p0 = pt(from);
        let d = `${moveTo ? 'M' : 'L'}${p0[0].toFixed(1)},${p0[1].toFixed(1)}`;
        for (let i = from; i !== to; i += step) {
            const j = i + step, pi = pt(i), pj = pt(j), pk = pt(i - step), pl = pt(j + step);
            const c1 = [pi[0] + (pj[0] - pk[0]) / 6, pi[1] + (pj[1] - pk[1]) / 6];
            const c2 = [pj[0] - (pl[0] - pi[0]) / 6, pj[1] - (pl[1] - pi[1]) / 6];
            d += `C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${pj[0].toFixed(1)},${pj[1].toFixed(1)}`;
        }
        return d;
    }

    // Index runs in [a, b] where every array has a value.
    function runs(a, b, ...arrs) {
        const out = [];
        for (let i = a; i <= b; i++) {
            if (arrs.some(x => !Number.isFinite(x[i]))) continue;
            let j = i;
            while (j + 1 <= b && arrs.every(x => Number.isFinite(x[j + 1]))) j++;
            out.push([i, j]);
            i = j;
        }
        return out;
    }

    // Week (Sunday-based) or month buckets covering the visible days.
    function makeBuckets(lo, hi, weekly) {
        const out = [];
        let start = weekly ? lo - utc(lo).getUTCDay() : monthStart(lo);
        while (start <= hi) {
            const end = weekly ? start + 7 : nextMonth(start);
            const b = { start, end, days: 0, mild: 0, mod: 0, sev: 0, pills: 0 };
            for (let d = Math.max(start, data.first); d < Math.min(end, data.end); d++) {
                const v = data.v[d - data.first];
                b.days++; b.pills += data.m[d - data.first];
                if (v >= SEVERE) b.sev++; else if (v >= MODERATE) b.mod++; else if (v > 0) b.mild++;
            }
            out.push(b);
            start = end;
        }
        return out;
    }

    function render() {
        W = plot.clientWidth || 300;
        const wide = W >= 700;
        H = Math.round(wide ? Math.max(420, Math.min(window.innerHeight - 260, 640)) : Math.max(340, Math.min(500, W * 1.15)));
        svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
        svg.setAttribute('width', W);
        svg.setAttribute('height', H);
        svg.replaceChildren();
        btns.forEach(b => b.classList.toggle('active', +b.dataset.days === activeRange));
        modeBtns.forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
        renderLegend();
        const pills = metric === 'pills', both = metric === 'both';
        const styled = metric === 'pain' || pills;       // the views that offer Trend / Scatter
        modes.style.display = styled ? '' : 'none';
        svg.setAttribute('aria-label', {
            activity: 'Migraine activity chart: migraine days per week', pain: 'Migraine pain trend chart',
            both: 'Migraine activity and pain trend chart', pills: 'Pill usage chart',
        }[metric]);

        const frqH = Math.round(Math.max(72, H * 0.24));
        frqBot = H - M.bottom; frqTop = frqBot - frqH;

        const p = ppd();
        const lo = Math.max(data.first, Math.floor(x0)), hi = Math.min(data.end - 1, Math.ceil(x1));

        const s = summarize(data, Math.max(data.first, Math.ceil(x0 - 0.5)), Math.min(data.end - 1, Math.floor(x1 - 0.5)));
        const weekly = x1 - x0 <= 75;
        buckets = makeBuckets(lo, hi, weekly);

        const grid = h('svg:g', { class: 'viz-grid' }, svg);
        drawHeader(lo, hi, p, grid);
        const defs = h('svg:defs', {}, svg);
        const cp = h('svg:clipPath', { id: clipId }, defs);
        h('svg:rect', { x: M.left, y: 0, width: plotW(), height: H }, cp);
        const g = h('svg:g', { 'clip-path': `url(#${clipId})` }, svg);

        const ctx = { lo, hi, p, s, grid, g, scatter: styled && mode === 'scatter' };
        const titled = M.top + 22;                       // room for a panel title under the header
        const tipDots = [];
        if (both) {
            const mid = Math.round((titled + frqBot) / 2);
            tipDots.push(drawTrendPanel('activity', titled, mid - 18, ctx, 'Migraine days per week'));
            tipDots.push(drawTrendPanel('pain', mid + 18, frqBot, ctx, 'Pain on migraine days'));
        } else {
            tipDots.push(metric === 'activity'
                ? drawTrendPanel('activity', titled, frqTop - 34, ctx, 'Migraine days per week (trend)')
                : drawTrendPanel(metric, M.top, frqTop - 30, ctx));
            drawBars(pills, weekly, p, grid, g);
        }

        if (tipDay != null && tipDay >= lo && tipDay <= hi) {
            const cx = sx(tipDay + 0.5);
            h('svg:line', { x1: cx, x2: cx, y1: M.top, y2: frqBot, class: 'viz-cross' }, svg);
            for (const cy of tipDots) if (cy != null) h('svg:circle', { cx, cy, r: 4, class: 'viz-trend-dot' }, svg);
        }
        renderTip(weekly);

        const k = `${metric}|${s.days}|${Math.ceil(x0 - 0.5)}|${data.v.length}|${data.end}`;
        if (k !== statsKey) {
            statsKey = k; renderStats(s);
            insights.setRange(data, Math.ceil(x0 - 0.5), Math.floor(x1 - 0.5));
        }
    }

    // Month columns + header (year row, month row), like Happy Scale.
    function drawHeader(lo, hi, p, grid) {
        const head = h('svg:g', { class: 'viz-head' }, svg);
        const years = [];
        for (let ms = monthStart(lo); ms <= hi; ms = nextMonth(ms)) {
            const me = nextMonth(ms), t = utc(ms), m = t.getUTCMonth();
            const xs = sx(ms), a = Math.max(xs, M.left), b = Math.min(sx(me), W - M.right);
            const monthPx = 30.4 * p;
            if (xs >= M.left && (monthPx >= 10 || m === 0 || (monthPx >= 5 && m % 3 === 0)))
                h('svg:line', { x1: xs, x2: xs, y1: M.top - 14, y2: frqBot, class: m === 0 ? 'month year' : 'month' }, grid);
            const w = b - a;
            if (w >= 9) h('svg:text', { x: (a + b) / 2, y: M.top - 20, 'text-anchor': 'middle' }, head, w >= 34 ? MONTHS[m] : LETTERS[m]);
            if (m === 0 || ms === monthStart(lo)) years.push([Math.max(xs, M.left) + 2, t.getUTCFullYear()]);
        }
        if (years.length > 1 && years[1][0] - years[0][0] < 46) years.shift();
        for (const [yx, label] of years) if (yx < W - 34) h('svg:text', { x: yx, y: 14, class: 'year' }, head, label);

        if (p >= 9) {
            const step = [1, 2, 3, 5, 7].find(s => s * p >= 22) ?? 7;
            for (let d = lo; d <= hi; d++) {
                const dom = utc(d).getUTCDate();
                if ((dom - 1) % step === 0 && dom < 30) h('svg:text', { x: sx(d + 0.5), y: M.top - 6, 'text-anchor': 'middle', class: 'dom' }, head, dom);
            }
        }
    }

    // One trend panel ('activity', 'pain' or 'pills') between y = panelTop and panelBot.
    // Returns the y of the trend on the selected day, or null.
    function drawTrendPanel(kind, panelTop, panelBot, { lo, hi, p, s, grid, g, scatter }, title) {
        const pills = kind === 'pills', activity = kind === 'activity';
        const ilo = lo - data.first, ihi = hi - data.first;
        const V = pills ? data.m : data.v;
        const F = activity ? data.af : pills ? data.mf : data.f, S = activity ? data.as : pills ? data.ms : data.s;
        const pillCols = pills && !scatter && p >= PILL_BARS_PPD;
        const trendOnly = activity || (pills && !scatter && !pillCols);
        const avg = activity ? (s.days ? s.mig / s.days * 7 : null)
            : pills ? (s.days ? s.meds / s.days : null) : (s.mig ? s.migSum / s.mig : null);
        sevTop = panelTop; sevBot = panelBot;
        if (title) h('svg:text', { x: M.left, y: panelTop - 9, class: 'viz-panel-title' }, svg, title);

        // Scale: fit to the worst visible day, at least 0–6 for pain and 0–4 for pills.
        let top = activity ? avg ?? 0 : 0;
        for (let i = ilo; i <= ihi; i++) top = Math.max(top, trendOnly ? 0 : V[i], F[i] || 0);
        let yStep = 2;
        if (activity) {
            // Days per week: fit the trend, never past 7.
            yMax = Math.min(7, Math.max(2, Math.ceil(top - 0.01)));
            yStep = yMax === 6 ? 2 : 1;
        } else if (trendOnly) {
            // Zoomed out: fit the pills-per-day trend itself (and the range average).
            yMax = Math.max(1, Math.ceil(top * 2) / 2);
            yStep = yMax <= 2 ? 0.5 : 1;
            yMax = Math.ceil(yMax / yStep) * yStep;
        } else if (pills) {
            yMax = Math.max(4, Math.ceil(top));
            yStep = yMax <= 6 ? 1 : 2;
            if (yMax % yStep) yMax++;
        } else {
            yMax = Math.min(10, Math.max(6, Math.ceil(top)));
            if (yMax % 2) yMax++;
        }
        const y0 = sy(0), yTop = sy(yMax);

        for (let v = 0; v <= yMax; v += yStep) {
            h('svg:line', { x1: M.left, x2: W - M.right, y1: sy(v), y2: sy(v), class: v === 0 ? 'base' : '' }, grid);
            h('svg:text', { x: M.left - 6, y: sy(v) + 4, 'text-anchor': 'end' }, grid, fmt(v));
        }

        const a0 = Math.max(0, ilo - 1), b0 = Math.min(data.v.length - 1, ihi + 1);
        if (!scatter) for (const [ra, rb] of runs(a0, b0, F, S)) {
            for (let i = ra; i < rb;) {
                const good = F[i] <= S[i];
                let j = i;
                while (j < rb && (F[j + 1] <= S[j + 1]) === good) j++;
                const end = Math.min(j + 1, rb);
                h('svg:path', { d: curve(F, i, end, ra, rb) + curve(S, end, i, ra, rb, false) + 'Z', class: good ? 'viz-good' : 'viz-bad' }, g);
                i = end;
            }
        }

        let lastShotX = -Infinity;
        for (const sh of data.shots) {
            const x = sx(sh.d);
            if (x < M.left || x > W - M.right) continue;
            const roomy = p >= 1.2;
            h('svg:line', { x1: x, x2: x, y1: roomy ? yTop : y0 - 7, y2: y0, class: roomy ? 'viz-shot' : 'viz-shot tick' }, g);
            if (!roomy || x - lastShotX < 30) continue;
            const n = (sh.label.match(/\d+(\.\d+)?/g) ?? []).map(Number);
            const prefix = /^aimovig/i.test(sh.label) ? 'Am' : /^ajovy/i.test(sh.label) ? 'A' : 'E';
            const right = x > W - M.right - 30;
            h('svg:text', { x: right ? x - 3 : x + 3, y: y0 - 4, 'text-anchor': right ? 'end' : 'start', class: 'viz-shot-label' }, g, n.length ? `${prefix}${Math.floor(Math.max(...n))}` : prefix);
            lastShotX = x;
        }

        // Dots (with stems to the trend when there's room). Thin them to faint dots when zoomed far out.
        const big = p >= 3;
        const r = scatter ? (p >= 10 ? 4.5 : p >= 4 ? 3.5 : p >= 1.5 ? 2.5 : 1.6)
            : p >= 10 ? 4.5 : p >= 5 ? 3.5 : big ? 2.5 : p >= 0.8 ? 1.6 : 1.2;
        if (scatter) {
            // Straight lines between consecutive migraine days; break after a week without one.
            let path = '', prev = null;
            for (let d = Math.max(data.first, lo - 8); d <= Math.min(data.end - 1, hi + 8); d++) {
                const v = V[d - data.first];
                if (!(v > 0)) continue;
                const x = sx(d + 0.5).toFixed(1), y = sy(v).toFixed(1);
                path += `${prev != null && d - prev <= 7 ? 'L' : 'M'}${x},${y}`;
                prev = d;
            }
            h('svg:path', { d: path, class: 'viz-scatter-line' }, g);
        }
        if (pillCols) {
            // Pills that day as columns from zero.
            const bw = Math.max(1, Math.min(p * 0.6, 14));
            const cols = h('svg:g', {}, g);
            for (let d = lo; d <= hi; d++) {
                const v = V[d - data.first];
                if (!(v > 0)) continue;
                const x = sx(d + 0.5);
                h('svg:rect', { x: x - bw / 2, y: sy(v), width: bw, height: y0 - sy(v), class: d === tipDay ? 'viz-bar tip' : 'viz-bar' }, cols);
            }
        } else if (!trendOnly) {
            const dots = h('svg:g', { class: !scatter && p < 0.8 ? 'viz-dots faint' : 'viz-dots' }, g);
            for (let d = lo; d <= hi; d++) {
                const i = d - data.first, v = V[i];
                if (!(v > 0)) continue;
                const x = sx(d + 0.5);
                if (!scatter && big && Number.isFinite(F[i])) h('svg:line', { x1: x, x2: x, y1: sy(v), y2: sy(F[i]), class: 'viz-stem' }, dots);
                h('svg:circle', { cx: x, cy: sy(v), r: d === tipDay ? r + 1.5 : r, class: r >= 2.5 ? 'viz-dot ring' : 'viz-dot' }, dots);
            }
        }

        if (activity && p >= ACT_TICKS_PPD) {
            // A tick under the axis for each migraine day, colored by severity like the bars.
            const tw = Math.max(1, Math.min(p * 0.6, 10));
            for (let d = lo; d <= hi; d++) {
                const v = V[d - data.first];
                if (v > 0) h('svg:rect', { x: sx(d + 0.5) - tw / 2, y: y0 + 3, width: tw, height: 6, rx: Math.min(1.5, tw / 2), class: `viz-frq ${v >= SEVERE ? 'sev' : v >= MODERATE ? 'mod' : 'mild'}` }, g);
            }
        }

        if (!scatter) for (const [ra, rb] of runs(a0, b0, F))
            h('svg:path', { d: curve(F, ra, rb, ra, rb), class: 'viz-trend' }, g);

        if (avg != null) {
            const y = sy(avg);
            h('svg:line', { x1: M.left, x2: W - M.right, y1: y, y2: y, class: 'viz-avg' }, svg);
            const label = activity ? `Avg ${fmt(avg)}/wk` : pills ? `Avg ${fmt(avg)}/day` : `Avg ${fmt(avg)}`;
            const lw = label.length * 6.6 + 12;
            const [lx, ly] = placeAvgPill(scatter ? null : F, y, lw, yTop, y0);
            h('svg:rect', { x: lx, y: ly, width: lw, height: 16, rx: 8, class: 'viz-avg-pill' }, svg);
            h('svg:text', { x: lx + lw / 2, y: ly + 12, 'text-anchor': 'middle', class: 'viz-avg-text' }, svg, label);
        }

        const ti = tipDay == null ? -1 : tipDay - data.first;
        return !scatter && Number.isFinite(F[ti]) ? sy(F[ti]) : null;
    }

    // Top-left corner for the 16px-tall average pill: at the right edge, as close to the average line (at y) as it
    // can sit without covering the trend. Only if the trend fills that whole edge does it slide left.
    function placeAvgPill(F, y, lw, yTop, y0) {
        const right = W - M.right - lw - 2, usual = y - 20 < yTop ? y + 4 : y - 20;
        if (!F) return [right, usual];
        const gap = 5, lowest = y0 - 32;                 // keep clear of the shot labels on the axis
        for (let x = right; x >= M.left; x -= 8) {
            let hiY = Infinity, loY = -Infinity;         // the trend's extent behind the pill
            for (let px = x - gap; px <= x + lw + gap; px += Math.min(2, ppd())) { // at least once per day, so no spike is missed
                const t = x0 + (px - M.left) / ppd() - data.first - 0.5, i = Math.floor(t);
                const a = F[i], b = F[i + 1];
                const v = Number.isFinite(a) && Number.isFinite(b) ? a + (b - a) * (t - i) : Number.isFinite(a) ? a : b;
                if (!Number.isFinite(v)) continue;
                hiY = Math.min(hiY, sy(v)); loY = Math.max(loY, sy(v));
            }
            const above = Math.min(y - 20, hiY - gap - 16), below = Math.max(y + 4, loY + gap);
            const fits = [above, below].filter(t => t >= yTop && t <= lowest);
            if (fits.length) return [x, fits.reduce((m, t) => Math.abs(t + 8 - y) < Math.abs(m + 8 - y) ? t : m)];
        }
        return [right, usual];
    }

    // Bar panel: migraine days (or pills) per week / month.
    function drawBars(pills, weekly, p, grid, g) {
        let cap = weekly ? 7 : 31, ticks = weekly ? [0, 7] : [0, 15, 31];
        if (pills) {
            const most = Math.max(0, ...buckets.map(b => b.pills));
            cap = weekly ? Math.max(7, Math.ceil((most + 1) / 2) * 2) : Math.max(10, Math.ceil((most + 1) / 10) * 10); // headroom for the label
            ticks = weekly ? [0, cap] : [0, cap / 2, cap];
        }
        const fy = n => frqBot - (n / cap) * (frqBot - frqTop);
        h('svg:text', { x: M.left, y: frqTop - 10, class: 'viz-panel-title' }, svg,
            `${pills ? 'Pills' : 'Migraine days'} per ${weekly ? 'week' : 'month'}`);
        for (const n of ticks) {
            h('svg:line', { x1: M.left, x2: W - M.right, y1: fy(n), y2: fy(n), class: n === 0 ? 'base' : '' }, grid);
            h('svg:text', { x: M.left - 6, y: fy(n) + 4, 'text-anchor': 'end' }, grid, n);
        }
        const gap = Math.min(2, Math.max(0.5, ((weekly ? 7 : 30) * p) * 0.08));
        for (const b of buckets) {
            const xa = sx(Math.max(b.start, data.first)) + gap / 2, xb = sx(Math.min(b.end, data.end)) - gap / 2;
            if (xb - xa < 0.5) continue;
            if (pills) {
                if (!b.pills) continue;
                h('svg:rect', { x: xa, y: fy(b.pills), width: xb - xa, height: frqBot - fy(b.pills), class: 'viz-frq pills' }, g);
                if (xb - xa >= 18) h('svg:text', { x: (xa + xb) / 2, y: fy(b.pills) - 4, 'text-anchor': 'middle', class: 'viz-frq-label' }, g, b.pills);
                continue;
            }
            let yb = frqBot;
            for (const [n, cls] of [[b.sev, 'sev'], [b.mod, 'mod'], [b.mild, 'mild']]) {
                if (!n) continue;
                const yt = fy(b.sev + b.mod + b.mild - (cls === 'sev' ? b.mod + b.mild : cls === 'mod' ? b.mild : 0));
                h('svg:rect', { x: xa, y: yt, width: xb - xa, height: Math.max(0, yb - yt - (yt > fy(cap) ? 0 : 0)), class: `viz-frq ${cls}` }, g);
                yb = yt;
            }
            const total = b.sev + b.mod + b.mild;
            if (total && xb - xa >= 18) h('svg:text', { x: (xa + xb) / 2, y: fy(total) - 4, 'text-anchor': 'middle', class: 'viz-frq-label' }, g, total);
        }
    }

    function renderTip(weekly) {
        if (tipDay == null || tipDay < data.first || tipDay >= data.end) { tip.hidden = true; return; }
        const info = data.byDay.get(tipDay), i = tipDay - data.first, v = data.v[i];
        tip.replaceChildren();
        const pills = metric === 'pills';
        h('div', { class: 'tip-value' }, tip, pills
            ? (info?.meds ? plural(info.meds, 'pill') : 'No pills')
            : v > 0 ? `Pain ${fmt(v)}` : info?.k === 'Sick' ? 'Sick' : 'No migraine');
        h('div', { class: 'tip-date' }, tip, long(tipDay));
        for (const t of info?.t ?? []) if (t.trim()) h('div', { class: 'tip-line' }, tip, t);
        if (!info) h('div', { class: 'tip-line' }, tip, 'No entry');
        const b = buckets.find(x => tipDay >= x.start && tipDay < x.end);
        const parts = [];
        if (pills) {
            parts.push(`Trend ${fmt(data.mf[i])} / day`);
            if (b) parts.push(`${plural(b.pills, 'pill')} this ${weekly ? 'week' : 'month'}`);
        } else {
            if (metric !== 'pain') parts.push(`Trend ${fmt(data.af[i])} days / week`);
            if (metric !== 'activity' && Number.isFinite(data.f[i])) parts.push(`Pain trend ${fmt(data.f[i])}`);
            if (b) parts.push(`${b.sev + b.mod + b.mild} of ${b.days} days this ${weekly ? 'week' : 'month'}`);
        }
        if (parts.length) h('div', { class: 'tip-avg' }, tip, parts.join(' · '));
        tip.hidden = false;
        const x = sx(tipDay + 0.5), tw = tip.offsetWidth;
        let left = x + 12;
        if (left + tw > W - 4) left = x - 12 - tw;
        tip.style.left = `${Math.max(4, left)}px`;
    }

    function tile(label, value, sub) {
        const t = h('div', { class: 'viz-tile' }, tiles);
        h('div', { class: 'viz-tile-value' }, t, value);
        h('div', { class: 'viz-tile-label' }, t, label);
        h('div', { class: 'viz-tile-sub' }, t, sub ?? '');
    }

    function bars(title, note, rows, fmtVal) {
        const box = h('section', { class: 'viz-box' }, patterns);
        h('h3', {}, box, title);
        if (note) h('p', { class: 'viz-note' }, box, note);
        const max = Math.max(...rows.map(r => r.value), 0.0001);
        for (const r of rows) {
            const row = h('div', { class: 'hbar' }, box);
            h('span', { class: 'hbar-label' }, row, r.label);
            const track = h('span', { class: 'hbar-track' }, row);
            const fill = h('span', { class: 'hbar-fill' }, track);
            fill.style.width = `${(r.value / max) * 100}%`;
            h('span', { class: 'hbar-value' }, row, r.n ? fmtVal(r) : '–');
        }
    }

    function renderStats(s) {
        const a = Math.max(data.first, Math.ceil(x0 - 0.5)), b = Math.min(data.end - 1, Math.floor(x1 - 0.5));
        const sameYear = utc(a).getUTCFullYear() === utc(b).getUTCFullYear();
        span.textContent = s.days
            ? `${sameYear ? mid(a) : `${mid(a)}, ${utc(a).getUTCFullYear()}`} – ${mid(b)}, ${utc(b).getUTCFullYear()} · ${plural(s.days, 'day')}`
            : '';

        // Same-length window just before this one, for comparison.
        const prevB = a - 1, prevA = Math.max(data.first, a - s.days);
        const prev = prevB >= data.first && prevB - prevA + 1 === s.days ? summarize(data, prevA, prevB) : null;

        tiles.replaceChildren();
        patterns.replaceChildren();
        monthsBox.replaceChildren();
        if (metric === 'pills') { renderPillStats(s, prev); return; }
        if (metric === 'activity') renderActivityTiles(s, prev); else renderPainTiles(s, prev);
        renderMigrainePatterns(s);
    }

    function previousTile(s, prev) {
        if (!prev) { tile('vs previous period', '–', 'not enough history'); return; }
        const dm = s.mig - prev.mig;
        tile('vs previous period', dm === 0 ? 'Same' : `${dm > 0 ? '▲' : '▼'} ${Math.abs(dm)}`,
            `${dm > 0 ? 'more' : dm < 0 ? 'fewer' : ''} migraine days (${prev.mig} → ${s.mig})`.trim());
    }

    function sinceTile() {
        let since = null;
        for (let i = data.v.length - 1; i >= 0; i--) if (data.v[i] > 0) { since = data.v.length - 1 - i; break; }
        tile('Days since last', since == null ? '–' : `${since}`, since === 0 ? 'migraine today' : 'migraine-free right now');
    }

    function renderActivityTiles(s, prev) {
        tile('Migraine days', `${s.mig}`, `of ${s.days} · ${pct(s.mig, s.days)}`);
        tile('Per week', s.days ? fmt(s.mig / s.days * 7) : '–', 'migraine days, on average');
        previousTile(s, prev);
        tile('Longest streak', plural(s.streak, 'day'), s.streakFrom != null ? `${short(s.streakFrom)} – ${short(s.streakTo)}` : '');
        tile('Longest pain-free', plural(s.longestFree, 'day'), s.freeFrom != null ? `${short(s.freeFrom)} – ${short(s.freeTo)}` : '');
        sinceTile();
        tile(`Moderate or worse (${MODERATE}+)`, `${s.moderate}`, s.mig ? `${pct(s.moderate, s.mig)} of migraines` : '');
        tile(`Severe (${SEVERE}+)`, `${s.severe}`, s.mig ? `${pct(s.severe, s.mig)} of migraines` : '');
        tile('Avg when it hits', s.mig ? fmt(s.migSum / s.mig) : '–', 'pain on migraine days');
        tile('Migraines treated', pct(s.migTreated, s.mig), s.mig ? `${s.migTreated} of ${s.mig} took pills` : '');
    }

    function renderPainTiles(s, prev) {
        tile('Migraine days', `${s.mig}`, `of ${s.days} · ${pct(s.mig, s.days)}`);
        tile('Avg daily pain', s.days ? fmt(s.sum / s.days) : '–', 'counting pain-free days');
        tile('Avg when it hits', s.mig ? fmt(s.migSum / s.mig) : '–', 'on migraine days');
        tile(`Severe (${SEVERE}+)`, `${s.severe}`, s.mig ? `${pct(s.severe, s.mig)} of migraines` : '');
        tile('Pills', `${s.meds}`, s.days ? `${fmt(s.meds / s.days * 7)} / week` : '');
        tile('Longest pain-free', plural(s.longestFree, 'day'), s.freeFrom != null ? `${short(s.freeFrom)} – ${short(s.freeTo)}` : '');
        tile('Woke with it', pct(s.woke, s.mig), s.mig ? `${s.woke} of ${s.mig} migraines` : '');
        previousTile(s, prev);
        tile('Worst day', s.worst ? fmt(s.worst) : '–', s.worstDay != null ? mid(s.worstDay) : '');
        sinceTile();
    }

    function renderMigrainePatterns(s) {
        const order = [1, 2, 3, 4, 5, 6, 0];
        bars('By weekday', '% of days with a migraine', order.map(i => ({
            label: WEEKDAYS[i], value: s.weekday[i].n ? s.weekday[i].mig / s.weekday[i].n : 0, n: s.weekday[i].n,
            mig: s.weekday[i].mig,
        })), r => pct(r.mig, r.n));

        const todTotal = Object.values(s.tod).reduce((x, y) => x + y, 0);
        bars('When it starts', 'Share of migraines with a known start', Object.entries(s.tod).map(([label, c]) => ({
            label, value: c, n: todTotal, c,
        })), r => pct(r.c, r.n));

        bars('Shot cycle', 'Migraine days by week since the last Emgality / Ajovy / Aimovig shot', s.cycle.map((c, i) => ({
            label: i < 3 ? `Week ${i + 1}` : 'Week 4+', value: c.n ? c.mig / c.n : 0, n: c.n, c,
        })), r => `${pct(r.c.mig, r.c.n)} · ${fmt(r.c.sum / r.c.n)}`);

        if (s.months.length > 1) {
            h('h3', {}, monthsBox, 'By month');
            const table = h('table', {}, monthsBox);
            const hr = h('tr', {}, h('thead', {}, table));
            for (const c of ['Month', 'Migraine days', 'Avg pain', 'Pills', 'Worst']) h('th', {}, hr, c);
            const body = h('tbody', {}, table);
            for (const m of [...s.months].reverse()) {
                const t = utc(m.start);
                const tr = h('tr', {}, body);
                h('td', {}, tr, `${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}${m.days < new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate() ? '*' : ''}`);
                h('td', {}, tr, `${m.mig} / ${m.days}`);
                h('td', {}, tr, m.mig ? fmt(m.migSum / m.mig) : '–');
                h('td', {}, tr, `${m.meds}`);
                h('td', {}, tr, m.worst ? fmt(m.worst) : '–');
            }
            h('p', { class: 'viz-note' }, monthsBox, '* partial month in this range. Avg pain is on migraine days.');
        }
    }

    function renderPillStats(s, prev) {
        tile('Pills', `${s.meds}`, s.days ? `${fmt(s.meds / s.days * 7)} / week` : '');
        tile('Pill days', `${s.pillDays}`, s.days ? `of ${s.days} · ${fmt(s.pillDays / s.days * 30.4)} / month` : '');
        tile('Per pill day', s.pillDays ? fmt(s.meds / s.pillDays) : '–', 'avg on days you took any');
        tile(`Heavy days (${HEAVY}+)`, `${s.heavy}`, s.pillDays ? `${pct(s.heavy, s.pillDays)} of pill days` : '');
        tile('Most in a day', s.maxPills ? `${s.maxPills}` : '–', s.maxPillsDay != null ? mid(s.maxPillsDay) : '');
        if (prev) {
            const dm = s.meds - prev.meds;
            tile('vs previous period', dm === 0 ? 'Same' : `${dm > 0 ? '▲' : '▼'} ${Math.abs(dm)}`,
                `${dm > 0 ? 'more' : dm < 0 ? 'fewer' : ''} pills (${prev.meds} → ${s.meds})`.trim());
        } else {
            tile('vs previous period', '–', 'not enough history');
        }
        tile('Migraines treated', pct(s.migTreated, s.mig), s.mig ? `${s.migTreated} of ${s.mig} took pills` : '');
        tile('Pills per migraine', s.mig ? fmt(s.migMeds / s.mig) : '–', 'avg on migraine days');
        tile('Longest pill-free', plural(s.longestPillFree, 'day'), s.pillFreeFrom != null ? `${short(s.pillFreeFrom)} – ${short(s.pillFreeTo)}` : '');

        let since = null;
        for (let i = data.m.length - 1; i >= 0; i--) if (data.m[i] > 0) { since = data.m.length - 1 - i; break; }
        tile('Days since last', since == null ? '–' : `${since}`, since === 0 ? 'pills today' : 'pill-free right now');

        const order = [1, 2, 3, 4, 5, 6, 0];
        bars('By weekday', 'Average pills per day', order.map(i => ({
            label: WEEKDAYS[i], value: s.weekday[i].n ? s.weekday[i].meds / s.weekday[i].n : 0, n: s.weekday[i].n,
        })), r => fmt(r.value));

        bars('By pain level', 'Average pills on days at each pain level', Object.entries(s.byPain).map(([label, c]) => ({
            label, value: c.n ? c.meds / c.n : 0, n: c.n, c,
        })), r => `${fmt(r.value)} · ${plural(r.c.n, 'day')}`);

        bars('Shot cycle', 'Average pills per day by week since the last Emgality / Ajovy / Aimovig shot', s.cycle.map((c, i) => ({
            label: i < 3 ? `Week ${i + 1}` : 'Week 4+', value: c.n ? c.meds / c.n : 0, n: c.n,
        })), r => fmt(r.value));

        if (s.months.length > 1) {
            h('h3', {}, monthsBox, 'By month');
            const table = h('table', {}, monthsBox);
            const hr = h('tr', {}, h('thead', {}, table));
            for (const c of ['Month', 'Pills', 'Pill days', 'Per week', 'Most']) h('th', {}, hr, c);
            const body = h('tbody', {}, table);
            for (const m of [...s.months].reverse()) {
                const t = utc(m.start);
                const tr = h('tr', {}, body);
                h('td', {}, tr, `${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}${m.days < new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate() ? '*' : ''}`);
                h('td', {}, tr, `${m.meds}`);
                h('td', {}, tr, `${m.pillDays} / ${m.days}`);
                h('td', {}, tr, fmt(m.meds / m.days * 7));
                h('td', {}, tr, m.maxPills ? `${m.maxPills}` : '–');
            }
            h('p', { class: 'viz-note' }, monthsBox, '* partial month in this range.');
        }
    }

    // ---- Gestures ----
    const pointers = new Map();
    let drag = null, pinch = null;
    const localX = e => e.clientX - svg.getBoundingClientRect().left;
    const dayAt = x => Math.floor(x0 + (x - M.left) / ppd());

    svg.addEventListener('pointerdown', e => {
        svg.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId, localX(e));
        if (pointers.size === 1) drag = { x: localX(e), x0, x1, moved: false };
        if (pointers.size === 2) {
            const [a, b] = [...pointers.values()];
            pinch = { dist: Math.max(10, Math.abs(a - b)), mid: (a + b) / 2, x0, x1 };
            drag = null;
        }
    });
    svg.addEventListener('pointermove', e => {
        if (!pointers.has(e.pointerId)) {
            if (e.pointerType === 'mouse') { tipDay = dayAt(localX(e)); schedule(); }
            return;
        }
        pointers.set(e.pointerId, localX(e));
        if (pinch && pointers.size >= 2) {
            const [a, b] = [...pointers.values()];
            const dist = Math.max(10, Math.abs(a - b)), m = (a + b) / 2;
            const s0 = pinch.x1 - pinch.x0;
            const anchor = pinch.x0 + (pinch.mid - M.left) / plotW() * s0;
            const s = Math.min(Math.max(s0 * pinch.dist / dist, MIN_SPAN), fullSpan());
            x0 = anchor - (m - M.left) / plotW() * s;
            x1 = x0 + s;
            activeRange = null; tipDay = null;
            clamp(); schedule();
        } else if (drag) {
            const dx = localX(e) - drag.x;
            if (Math.abs(dx) > 6) drag.moved = true;
            if (drag.moved) {
                const shift = -dx / (plotW() / (drag.x1 - drag.x0));
                x0 = drag.x0 + shift; x1 = drag.x1 + shift;
                activeRange = null; tipDay = null;
                clamp(); schedule();
            }
        }
    });
    const end = e => {
        if (!pointers.has(e.pointerId)) return;
        pointers.delete(e.pointerId);
        if (drag && !drag.moved && e.type === 'pointerup') {
            const d = dayAt(localX(e));
            tipDay = tipDay === d && e.pointerType !== 'mouse' ? null : d;
            schedule();
        }
        if (pointers.size < 2) pinch = null;
        if (pointers.size === 0) drag = null;
        else if (pointers.size === 1) { const [x] = pointers.values(); drag = { x, x0, x1, moved: true }; }
    };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);
    svg.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !pointers.size) { tipDay = null; schedule(); } });
    svg.addEventListener('wheel', e => {
        e.preventDefault();
        const x = localX(e), s0 = x1 - x0;
        const anchor = x0 + (x - M.left) / plotW() * s0;
        const s = Math.min(Math.max(s0 * Math.exp(e.deltaY * 0.002), MIN_SPAN), fullSpan());
        x0 = anchor - (x - M.left) / plotW() * s; x1 = x0 + s;
        activeRange = null;
        clamp(); schedule();
    }, { passive: false });

    const ro = new ResizeObserver(schedule);
    ro.observe(plot);
    window.addEventListener('resize', schedule);
    setRange(30);

    return {
        setMetric(m) {
            metric = validMetric(m);
            statsKey = '';
            schedule();
        },
        update(p) {
            const keepEnd = x1 >= data.end - 0.01;
            data = prepare(p);
            statsKey = '';
            if (keepEnd) { const s = x1 - x0; x1 = data.end; x0 = x1 - s; }
            clamp(); schedule();
        },
        dispose() { insights.dispose(); ro.disconnect(); window.removeEventListener('resize', schedule); cancelAnimationFrame(raf); root.replaceChildren(); },
    };
}
