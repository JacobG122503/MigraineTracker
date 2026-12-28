// The math behind the Deep dive cards. Pure functions over the arrays prepare() builds in chart.js; no DOM.
// Days are Unix day numbers. A blank day is a real migraine-free day, except today until something is logged.

export const SEVERE = 6, MODERATE = 4;
const weekday = d => (((d + 4) % 7) + 7) % 7;            // 1970-01-01 was a Thursday; 0 = Sunday
const ymd = d => { const t = new Date(d * 86400000); return [t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()]; };
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
const variance = a => { const m = mean(a); return a.length > 1 ? a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1) : NaN; };
export const quantile = (sorted, q) => {
    if (!sorted.length) return NaN;
    const p = (sorted.length - 1) * q, i = Math.floor(p);
    return sorted[i] + (p - i) * ((sorted[i + 1] ?? sorted[i]) - sorted[i]);
};

/** Two-sided p-value for a z score. */
export function pFromZ(z) {
    const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
    return Math.min(1, t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x));
}

/** A rate k/n with its 95% Wilson interval. */
export function rate(k, n) {
    if (!n) return { k, n, p: NaN, lo: NaN, hi: NaN };
    const z = 1.96, p = k / n, den = 1 + z * z / n, mid = (p + z * z / (2 * n)) / den;
    const half = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / den;
    return { k, n, p, lo: Math.max(0, mid - half), hi: Math.min(1, mid + half) };
}

/** Two independent rates: p-value for "these are the same". */
function twoRates(a, b, inflate = 1) {
    const pool = (a.k + b.k) / (a.n + b.n), se = Math.sqrt(pool * (1 - pool) * (1 / a.n + 1 / b.n) * inflate);
    return se > 0 ? pFromZ((a.p - b.p) / se) : 1;
}

/** Chi-square p-value for even degrees of freedom (closed form). */
export function chiP(x, df) {
    let term = 1, sum = 1;
    for (let i = 1; i < df / 2; i++) { term *= x / 2 / i; sum += term; }
    return Math.exp(-x / 2) * sum;
}

export function autocorr(x, maxLag) {
    const m = mean(x), c0 = x.reduce((s, v) => s + (v - m) ** 2, 0), out = [];
    for (let k = 1; k <= maxLag; k++) {
        let s = 0;
        for (let i = k; i < x.length; i++) s += (x[i] - m) * (x[i - k] - m);
        out.push(c0 ? s / c0 : 0);
    }
    return out;
}

/** Migraines cluster, so days aren't independent. How many times more variance that gives a count (at least 1). */
export function clusterFactor(x) {
    let f = 1;
    for (const r of autocorr(x, Math.min(14, Math.floor(x.length / 4)))) { if (r <= 0) break; f += 2 * r; }
    return f;
}

/** Last L days against the L days before them. */
export function comparePeriods(hit, L) {
    const n = hit.length;
    if (n < 2 * L) return null;
    const now = hit.slice(n - L), before = hit.slice(n - 2 * L, n - L);
    const sum = a => a.reduce((x, y) => x + y, 0);
    const a = rate(sum(now), L), b = rate(sum(before), L);
    const f = clusterFactor([...before.map(x => x - b.p), ...now.map(x => x - a.p)]);
    const p = a.k + b.k < 5 ? null : twoRates(a, b, f);  // too few migraines to test
    return { L, now: a.k, before: b.k, change: b.k ? a.k / b.k - 1 : null, p };
}

function pearson(xs, ys) {
    const mx = mean(xs), my = mean(ys);
    let sxy = 0, sxx = 0, syy = 0;
    xs.forEach((x, i) => { sxy += (x - mx) * (ys[i] - my); sxx += (x - mx) ** 2; syy += (ys[i] - my) ** 2; });
    return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
}

export const CLEAR_BUCKETS = [['Migraine day before', 0, 0], ['1 clear day', 1, 1], ['2 clear days', 2, 2], ['3 clear days', 3, 3],
    ['4–6 clear days', 4, 6], ['7–13 clear days', 7, 13], ['14+ clear days', 14, Infinity]];
export const START_BLOCKS = ['Woke', 'Morning', 'Afternoon', 'Evening', 'Night'];
const block = i => i?.w ? 0 : i?.hr == null ? -1 : i.hr >= 5 && i.hr < 12 ? 1 : i.hr >= 12 && i.hr < 17 ? 2 : i.hr >= 17 && i.hr < 21 ? 3 : 4;
export const PAIN_LEVELS = [['Under 3', 0, 3], ['3–3.5', 3, 4], ['4–4.5', 4, 5], ['5–5.5', 5, 6], ['6–6.5', 6, 7], ['7+', 7, 99]];
const drugOf = label => /^aimovig/i.test(label) ? 'Aimovig' : /^ajovy/i.test(label) ? 'Ajovy' : 'Emgality';

/** Everything the Deep dive shows for days a..b (clamped to known days). */
export function analyze(data, a, b) {
    const last = data.first + data.known - 1;
    a = Math.max(a, data.first); b = Math.min(b, last);
    const N = b - a + 1;
    if (N < 14) return null;
    const v = [], hit = [], meds = [], info = [];
    for (let d = a; d <= b; d++) {
        const i = d - data.first;
        v.push(data.v[i]); hit.push(data.v[i] > 0 ? 1 : 0); meds.push(data.m[i]); info.push(data.byDay.get(d));
    }
    const mig = [];                                     // indexes of migraine days
    hit.forEach((x, i) => { if (x) mig.push(i); });
    const r = { a, b, N, mig: mig.length, base: rate(mig.length, N) };
    if (!mig.length) return r;

    // ---- Attacks: runs of consecutive migraine days, and the clear gaps between them ----
    const attacks = [];
    for (let i = 0; i < N; i++) if (hit[i]) {
        let j = i; while (hit[j + 1]) j++;
        attacks.push({ from: a + i, to: a + j, len: j - i + 1, peak: Math.max(...v.slice(i, j + 1)), pain: v.slice(i, j + 1).reduce((x, y) => x + y, 0) });
        i = j;
    }
    const gaps = attacks.slice(1).map((x, i) => x.from - attacks[i].to - 1);
    const sortedGaps = [...gaps].sort((x, y) => x - y);
    r.attacks = { list: attacks, n: attacks.length, avgLen: mean(attacks.map(x => x.len)), gaps, medianGap: quantile(sortedGaps, .5), p90Gap: quantile(sortedGaps, .9) };

    // ---- Odds of a migraine given how long it's been ----
    const odds = CLEAR_BUCKETS.map(([label, from, to]) => ({ label, from, to, k: 0, n: 0, wk: 0, wn: 0 }));
    const bucketOf = c => odds.find(o => c >= o.from && c <= o.to);
    let clear = null;                                   // clear days since the last migraine; null before the first
    for (let i = 0; i < N; i++) {
        if (clear != null) {
            const o = bucketOf(clear);
            o.n++; o.k += hit[i];
            if (i + 7 <= N) { o.wn++; if (hit.slice(i, i + 7).some(Boolean)) o.wk++; }
        }
        clear = hit[i] ? 0 : clear == null ? null : clear + 1;
    }
    r.odds = odds.map(o => ({ ...o, ...rate(o.k, o.n), week: rate(o.wk, o.wn) }));
    r.clearNow = clear;
    r.oddsNow = clear == null ? undefined : r.odds.find(o => clear >= o.from && clear <= o.to);
    r.oddsDay = b + 1;
    const afterClear = r.odds.slice(1).reduce((s, o) => ({ k: s.k + o.k, n: s.n + o.n }), { k: 0, n: 0 });
    r.cluster = { after: r.odds[0], clear: rate(afterClear.k, afterClear.n) };
    if (r.cluster.after.n && r.cluster.clear.n) {
        r.cluster.p = twoRates(r.cluster.after, r.cluster.clear);
        r.cluster.ratio = r.cluster.after.p / r.cluster.clear.p;
    }

    // ---- Calendar patterns ----
    const wd = Array.from({ length: 7 }, () => [0, 0]), moy = Array.from({ length: 12 }, () => [0, 0]);
    const heat = Array.from({ length: 7 }, () => [0, 0, 0, 0, 0]);
    const months = [];
    for (let i = 0; i < N; i++) {
        const d = a + i, w = weekday(d), [y, m, dom] = ymd(d);
        wd[w][0] += hit[i]; wd[w][1]++; moy[m][0] += hit[i]; moy[m][1]++;
        if (hit[i] && block(info[i]) >= 0) heat[w][block(info[i])]++;
        if (!months.length || months.at(-1).key !== y * 12 + m) months.push({ key: y * 12 + m, y, m, days: 0, mig: 0, pain: 0, meds: 0, severe: 0, size: new Date(Date.UTC(y, m + 1, 0)).getUTCDate() });
        const mo = months.at(-1);
        mo.days++; mo.mig += hit[i]; mo.pain += v[i]; mo.meds += meds[i]; if (v[i] >= SEVERE) mo.severe++;
    }
    r.weekday = wd.map(x => rate(...x));
    let chi = 0;
    for (const x of r.weekday) if (r.base.p < 1) chi += (x.k - x.n * r.base.p) ** 2 / (x.n * r.base.p * (1 - r.base.p));
    r.weekdayP = N >= 70 ? chiP(chi, 6) : null;
    r.weekend = rate(wd[0][0] + wd[6][0], wd[0][1] + wd[6][1]);
    r.weekdays = rate(r.mig - r.weekend.k, N - r.weekend.n);
    r.weekendP = N >= 70 ? twoRates(r.weekend, r.weekdays) : null;
    r.monthOfYear = moy.map(x => rate(...x));
    r.heat = heat;
    r.months = months;
    const full = months.filter(m => m.days === m.size && m.mig > 0);
    r.monthScatter = full.map(m => ({ ...m, x: m.mig / m.days * 7, avg: m.pain / m.mig }));
    r.monthR = full.length >= 6 ? pearson(r.monthScatter.map(m => m.x), r.monthScatter.map(m => m.avg)) : null;
    if (r.monthR != null) { const c = Math.min(.999999, Math.abs(r.monthR)); r.monthRP = full.length > 3 ? pFromZ(Math.atanh(c) * Math.sqrt(full.length - 3)) : null; }

    // ---- Pain ----
    const pains = mig.map(i => v[i]).sort((x, y) => x - y), total = pains.reduce((x, y) => x + y, 0);
    const hist = new Map();
    for (const p of pains) { const k = Math.round(p * 2) / 2; hist.set(k, (hist.get(k) ?? 0) + 1); }
    let acc = 0, half = 0;
    for (let i = pains.length - 1; i >= 0 && acc < total / 2; i--) { acc += pains[i]; half++; }
    r.pain = { hist, total, mean: total / pains.length, median: quantile(pains, .5), p90: quantile(pains, .9), sd: Math.sqrt(variance(pains)), halfDays: half };

    const esc = [['Mild', 0, MODERATE], ['Moderate', MODERATE, SEVERE], ['Severe', SEVERE, 99]].map(([label, lo, hi]) => ({ label, lo, hi, n: 0, to: [0, 0, 0] }));
    let rose = 0, rise = 0, known = 0;
    for (const i of mig) {
        const s = info[i]?.s; if (s == null) continue;
        known++; if (v[i] > s) { rose++; rise += v[i] - s; }
        const e = esc.find(x => s >= x.lo && s < x.hi); e.n++; e.to[v[i] >= SEVERE ? 2 : v[i] >= MODERATE ? 1 : 0]++;
    }
    r.escalation = { rose: rate(rose, known), rise: rose ? rise / rose : 0, from: esc };

    const hours = new Array(24).fill(0), blocks = START_BLOCKS.map(label => ({ label, pains: [] }));
    for (const i of mig) {
        const bl = block(info[i]);
        if (bl >= 0) blocks[bl].pains.push(v[i]);
        if (!info[i]?.w && info[i]?.hr != null) hours[Math.floor(info[i].hr) % 24]++;
    }
    r.hours = hours;
    r.blocks = blocks.map(x => ({ label: x.label, n: x.pains.length, avg: mean(x.pains), se: Math.sqrt(variance(x.pains) / x.pains.length) }));
    const woke = blocks[0].pains, day = blocks.slice(1).flatMap(x => x.pains);
    if (woke.length >= 8 && day.length >= 8) {
        const se = Math.sqrt(variance(woke) / woke.length + variance(day) / day.length);
        r.woke = { avg: mean(woke), other: mean(day), n: woke.length, p: se > 0 ? pFromZ((mean(woke) - mean(day)) / se) : 1 };
    }

    // ---- Pills ----
    r.treat = PAIN_LEVELS.map(([label, lo, hi]) => { const xs = mig.filter(i => v[i] >= lo && v[i] < hi); return { label, ...rate(xs.filter(i => meds[i] > 0).length, xs.length) }; });
    const byMed = new Map();
    for (let i = 0; i < N; i++) for (const name of new Set(info[i]?.names ?? [])) {
        const m = byMed.get(name) ?? { name, doses: 0, days: 0, pains: [], next: 0, nextN: 0 };
        byMed.set(name, m);
        m.days++; m.doses += info[i].names.filter(x => x === name).length;
        if (hit[i]) { m.pains.push(v[i]); if (i + 1 < N) { m.nextN++; m.next += hit[i + 1]; } }
    }
    r.meds = [...byMed.values()].map(m => ({ ...m, avg: mean(m.pains), next: rate(m.next, m.nextN) })).sort((x, y) => y.days - x.days);
    const nextDay = f => { const xs = mig.filter(i => i + 1 < N && f(i)); return rate(xs.filter(i => hit[i + 1]).length, xs.length); };
    r.nextTreated = nextDay(i => meds[i] > 0);
    r.nextUntreated = nextDay(i => !(meds[i] > 0));

    // ---- Rolling 30-day counts ----
    if (N >= 30) {
        const roll = f => { const out = []; let s = 0; for (let i = 0; i < N; i++) { s += f(i); if (i >= 30) s -= f(i - 30); if (i >= 29) out.push(s); } return out; };
        r.roll = { start: a + 29, mig: roll(i => hit[i]), pills: roll(i => meds[i] > 0 ? 1 : 0), pain: roll(i => v[i]) };
    }

    // ---- Shots: which cycle day each day falls on ----
    const shots = data.shots.filter(s => s.d <= b);
    if (shots.length) {
        const cyc = Array.from({ length: 42 }, () => [0, 0]), drugs = new Map();
        const add = (k, i) => { const x = drugs.get(k) ?? { name: k, k: 0, n: 0, pain: 0, shots: 0 }; drugs.set(k, x); x.k += hit[i]; x.n++; x.pain += v[i]; };
        let si = -1;
        for (let i = 0; i < N; i++) {
            while (si + 1 < shots.length && shots[si + 1].d <= a + i) si++;
            if (si < 0) { add('Before first shot', i); continue; }
            const c = a + i - shots[si].d;
            if (c < 42) { cyc[c][0] += hit[i]; cyc[c][1]++; }
            if (c < 35) add(drugOf(shots[si].label), i); else add('Lapsed (5+ weeks)', i);
        }
        for (const s of shots) if (s.d >= a) { const x = drugs.get(drugOf(s.label)); if (x) x.shots++; }
        const smooth = cyc.map((_, i) => { let k = 0, n = 0; for (let j = Math.max(0, i - 2); j <= Math.min(41, i + 2); j++) { k += cyc[j][0]; n += cyc[j][1]; } return { ...rate(k, n), own: cyc[i][1] }; });
        const span = (x, y) => rate(cyc.slice(x, y).reduce((s, q) => s + q[0], 0), cyc.slice(x, y).reduce((s, q) => s + q[1], 0));
        const early = span(0, 14), late = span(21, 42);
        const card = shots.map((s, i) => {
            const from = s.d - a; if (from < 0 || from + 28 > N) return null;
            return { d: s.d, label: s.label, k: hit.slice(from, from + 28).reduce((x, y) => x + y, 0), severe: v.slice(from, from + 28).filter(x => x >= SEVERE).length };
        }).filter(Boolean);
        r.shots = { cycle: smooth, early, late, p: early.n >= 28 && late.n >= 28 ? twoRates(early, late, clusterFactor(hit)) : null, card, drugs: [...drugs.values()].map(x => ({ ...x, ...rate(x.k, x.n) })) };
    }

    // ---- Rhythm ----
    if (N >= 120) {
        const ac = autocorr(hit, 35), band = 1.96 / Math.sqrt(N);
        let peak = -1;                                  // strongest local peak past the first few (clustering) lags
        for (let i = 4; i < 34; i++) if (ac[i] > band && ac[i] >= ac[i - 1] && ac[i] >= ac[i + 1] && (peak < 0 || ac[i] > ac[peak])) peak = i;
        r.rhythm = { ac, band, peak: peak < 0 ? null : peak + 1 };
    }

    // ---- Records ----
    const window = (arr, L, sign) => {
        if (N < L) return null;
        let s = arr.slice(0, L).reduce((x, y) => x + y, 0), best = s, at = 0;
        for (let i = L; i < N; i++) { s += arr[i] - arr[i - L]; if (sign * (s - best) > 1e-9) { best = s; at = i - L + 1; } }
        return { value: best, from: a + at, to: a + at + L - 1 };
    };
    let sevGap = { len: 0 }, run = 0;
    for (let i = 0; i < N; i++) { run = v[i] >= SEVERE ? 0 : run + 1; if (run > sevGap.len) sevGap = { len: run, from: a + i - run + 1, to: a + i }; }
    const fm = months.filter(m => m.days === m.size);
    r.records = {
        worst7: window(v, 7, 1), worst30: window(hit, 30, 1), best30: window(hit, 30, -1), severeFree: sevGap,
        longestAttack: attacks.reduce((x, y) => y.len > x.len ? y : x), heaviest: attacks.reduce((x, y) => y.pain > x.pain ? y : x),
        bestMonth: fm.length ? fm.reduce((x, y) => y.mig / y.days < x.mig / x.days ? y : x) : null,
        worstMonth: fm.length ? fm.reduce((x, y) => y.mig / y.days > x.mig / x.days ? y : x) : null,
    };
    return r;
}

/** Things that only make sense against the whole history: period comparisons, projections, and years. */
export function overall(data) {
    const N = data.known, hit = Array.from(data.v.subarray(0, N), x => x > 0 ? 1 : 0), last = data.first + N - 1;
    const compare = [30, 90, 180, 365].map(L => comparePeriods(hit, L)).filter(Boolean);
    const years = [];
    for (let i = 0; i < N; i++) {
        const d = data.first + i, [y] = ymd(d), v = data.v[i];
        if (!years.length || years.at(-1).y !== y) years.push({ y, start: Date.UTC(y, 0, 1) / 86400000, from: d, days: 0, mig: 0, pain: 0, severe: 0, meds: 0, cum: [] });
        const q = years.at(-1);
        q.days++; q.mig += hit[i]; q.pain += v; q.meds += data.m[i]; if (v >= SEVERE) q.severe++;
        q.cum.push(q.mig);
    }
    let project = null;
    if (N >= 60) {
        const recent = hit.slice(-90), p = mean(recent), f = clusterFactor(recent), [y, m, dom] = ymd(last);
        const make = (start, end) => {
            const so = hit.slice(Math.max(0, start - data.first)).reduce((x, z) => x + z, 0), left = end - last - 1;
            const mid = so + left * p, w = 1.28 * Math.sqrt(left * p * (1 - p) * f);
            return { so, left, mid, lo: Math.max(so, Math.round(mid - w)), hi: Math.min(so + left, Math.round(mid + w)) };
        };
        project = { y, m, month: make(Date.UTC(y, m, 1) / 86400000, Date.UTC(y, m + 1, 1) / 86400000), year: make(Date.UTC(y, 0, 1) / 86400000, Date.UTC(y + 1, 0, 1) / 86400000) };
    }
    return { compare, years, project, last };
}
