/* Brand performance dashboard. Static: reads data/dashboard.json or data/dashboard.enc.json. */
(() => {
'use strict';

// ---------- small helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const el = (tag, attrs = {}, html) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (html !== undefined) e.innerHTML = html; return e; };
const store = {
  get(k, d) { try { const v = localStorage.getItem('sbu.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('sbu.' + k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
  del(k) { try { localStorage.removeItem('sbu.' + k); } catch { /* ignore */ } },
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nIN = (n, d = 0) => (Number.isFinite(n) ? n.toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d }) : '—');
function inr(n, short = true) {
  if (!Number.isFinite(n)) return '—';
  const a = Math.abs(n), s = n < 0 ? '−' : '';
  if (!short) return s + '₹' + nIN(a);
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(a >= 1e9 ? 0 : 2)} Cr`;
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(1)} L`;
  return s + '₹' + nIN(a);
}
const pct = (a, b, d = 1) => (b ? (100 * a) / b : NaN);
const fp = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) + '%' : '—');
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function dayList(from, to) { const out = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out; }
const monthStart = (iso) => iso.slice(0, 8) + '01';
const monthEnd = (iso) => { const [y, m] = iso.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const shortDate = (iso) => { const d = new Date(iso + 'T00:00:00Z'); return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }); };

// ---------- state ----------
let DATA = null;
const S = { from: null, to: null, brands: new Set(), sort: { key: 'total', dir: -1 }, q: '' };

// ---------- loading & decryption ----------
const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function decryptBox(box, pw) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64d(box.salt), iterations: box.iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64d(box.iv) }, key, b64d(box.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}
async function load() {
  const bust = '?t=' + Date.now();
  const encRes = await fetch('data/dashboard.enc.json' + bust).catch(() => null);
  if (encRes && encRes.ok) {
    const box = await encRes.json();
    const saved = store.get('pw', null);
    if (saved) { try { return start(await decryptBox(box, saved)); } catch { store.del('pw'); } }
    $('#gate').hidden = false;
    $('#gatePw').focus();
    $('#gateForm').onsubmit = async (e) => {
      e.preventDefault();
      const pw = $('#gatePw').value;
      try {
        const d = await decryptBox(box, pw);
        if ($('#gateRemember').checked) store.set('pw', pw);
        $('#gate').hidden = true; start(d);
      } catch { $('#gateErr').hidden = false; }
    };
    return;
  }
  const r = await fetch('data/dashboard.json' + bust).catch(() => null);
  if (!r || !r.ok) { document.body.innerHTML = '<p style="padding:40px">No data yet. Run the “Update dashboard data” workflow once (Actions tab), then reload.</p>'; return; }
  start(await r.json());
}

// ---------- aggregation ----------
const ids = () => DATA.brand_order.filter((b) => DATA.brands[b]);
const sel = () => ids().filter((b) => S.brands.has(b));
const blank = () => ({ lead: 0, conv: 0, fa: 0, fc: 0, ra: 0, rc: 0, due: 0, rec: 0, dcnt: 0 });
function addInto(t, v, dueOk) {
  if (!v) return t;
  t.lead += v.lead || 0; t.conv += v.conv || 0; t.fa += v.fa || 0; t.fc += v.fc || 0; t.ra += v.ra || 0; t.rc += v.rc || 0;
  if (dueOk) { t.due += v.due || 0; t.rec += v.rec || 0; t.dcnt += v.dcnt || 0; }
  return t;
}
function totals(brands, from, to) {
  const t = blank();
  for (const b of brands) { const day = DATA.daily[b] || {}; for (const d of dayList(from, to)) addInto(t, day[d], d <= DATA.today); }
  return t;
}
function series(brands, from, to) {
  return dayList(from, to).map((d) => { const t = blank(); for (const b of brands) addInto(t, (DATA.daily[b] || {})[d], d <= DATA.today); t.date = d; return t; });
}
function projection(b) {
  const today = DATA.today, ms = monthStart(today), me = monthEnd(today);
  const brand = DATA.brands[b];
  const day = DATA.daily[b] || {};
  const target = (brand.target_cr || 0) * 1e7;
  const restDays = dayList(addDays(today, 1), me).length;
  if (brand.target_only) return { mtd: NaN, pace: NaN, proj: NaN, target, need: NaN, restDays };
  const disb = (d) => { const v = day[d]; return v ? (v.fa || 0) + (v.ra || 0) : 0; };
  let done = 0; for (const d of dayList(ms, addDays(today, -1))) done += disb(d);
  const todayAmt = disb(today);
  let last7 = 0; for (const d of dayList(addDays(today, -7), addDays(today, -1))) last7 += d >= ms ? disb(d) : 0;
  const nDays7 = Math.min(7, dayList(ms, addDays(today, -1)).length) || 1;
  const pace = last7 / nDays7;
  const proj = done + Math.max(todayAmt, pace) + restDays * pace;
  const mtd = done + todayAmt;
  const left = restDays + 0.5;
  return { mtd, pace, proj, target, need: target ? Math.max(0, (target - mtd) / left) : NaN, restDays };
}

// ---------- charts (plain SVG, no libraries) ----------
function chart(host, labels, bars, line, opts = {}) {
  host.innerHTML = '';
  const W = 640, H = 260, P = { l: 52, r: line ? 46 : 12, t: 10, b: 28 };
  const iw = W - P.l - P.r, ih = H - P.t - P.b, n = labels.length;
  const stack = labels.map((_, i) => bars.reduce((s, b) => s + (b.values[i] || 0), 0));
  const yMax = niceMax(Math.max(1, ...stack));
  const lMax = line ? (line.max ?? niceMax(Math.max(1, ...line.values.filter(Number.isFinite)))) : 1;
  const bw = Math.max(2, (iw / Math.max(n, 1)) * 0.68);
  const x = (i) => P.l + (iw / Math.max(n, 1)) * (i + 0.5);
  const y = (v) => P.t + ih - (v / yMax) * ih;
  const yl = (v) => P.t + ih - (v / lMax) * ih;
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.label || 'chart')}">`;
  for (let k = 0; k <= 4; k++) {
    const v = (yMax * k) / 4, yy = y(v);
    s += `<line x1="${P.l}" x2="${W - P.r}" y1="${yy}" y2="${yy}" stroke="var(--line)" stroke-width="1"/>`;
    s += `<text x="${P.l - 6}" y="${yy + 4}" text-anchor="end">${esc(opts.yFmt ? opts.yFmt(v) : nIN(v))}</text>`;
    if (line) s += `<text x="${W - P.r + 6}" y="${yy + 4}">${esc(line.fmt((lMax * k) / 4))}</text>`;
  }
  labels.forEach((lab, i) => {
    let acc = 0;
    for (const b of bars) { const v = b.values[i] || 0; if (v > 0) { s += `<rect x="${x(i) - bw / 2}" y="${y(acc + v)}" width="${bw}" height="${Math.max(0, y(acc) - y(acc + v))}" fill="${b.color}" rx="1.5"/>`; } acc += v; }
    const every = Math.ceil(n / 12);
    if (i % every === 0 || i === n - 1) s += `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(shortDate(lab))}</text>`;
  });
  if (opts.refLine && line) { const ry = yl(opts.refLine); s += `<line x1="${P.l}" x2="${W - P.r}" y1="${ry}" y2="${ry}" stroke="var(--bad)" stroke-dasharray="5 4" stroke-width="1.5"/><text x="${P.l + 4}" y="${ry - 5}" style="fill:var(--bad)">${esc(opts.refLabel || '')}</text>`; }
  if (line) {
    const pts = line.values.map((v, i) => (Number.isFinite(v) ? `${x(i)},${yl(Math.min(v, lMax))}` : null));
    let path = '', pen = false;
    pts.forEach((p) => { if (!p) { pen = false; return; } path += (pen ? 'L' : 'M') + p; pen = true; });
    s += `<path d="${path}" fill="none" stroke="${line.color}" stroke-width="2.2" stroke-linejoin="round"/>`;
    pts.forEach((p) => { if (p) { const [a, b] = p.split(','); s += `<circle cx="${a}" cy="${b}" r="2.6" fill="${line.color}"/>`; } });
  }
  labels.forEach((_, i) => { s += `<rect data-i="${i}" x="${x(i) - iw / n / 2}" y="${P.t}" width="${iw / n}" height="${ih}" fill="transparent"/>`; });
  s += '</svg>';
  host.innerHTML = s;
  const legend = el('div', { class: 'legend' });
  for (const b of bars) legend.append(el('span', {}, `<i style="background:${b.color}"></i>${esc(b.name)}`));
  if (line) legend.append(el('span', {}, `<i style="background:${line.color};height:3px"></i>${esc(line.name)}`));
  host.append(legend);
  const tip = el('div', { class: 'tip' }); host.append(tip);
  const svg = host.querySelector('svg');
  svg.addEventListener('mousemove', (e) => {
    const t = e.target.closest('rect[data-i]'); if (!t) { tip.style.display = 'none'; return; }
    const i = +t.dataset.i;
    const rows = bars.map((b) => `${esc(b.name)}: <b>${esc(opts.tipFmt ? opts.tipFmt(b.values[i] || 0) : nIN(b.values[i] || 0))}</b>`);
    if (line) rows.push(`${esc(line.name)}: <b>${esc(line.fmt(line.values[i]))}</b>`);
    if (opts.extra) rows.push(...opts.extra(i));
    tip.innerHTML = `<b>${esc(shortDate(labels[i]))}</b><br>${rows.join('<br>')}`;
    const r = svg.getBoundingClientRect(), hr = host.getBoundingClientRect();
    tip.style.left = (r.left - hr.left + (x(i) / W) * r.width) + 'px';
    tip.style.top = (r.top - hr.top + 20) + 'px';
    tip.style.display = 'block';
  });
  svg.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
}
function niceMax(v) { const p = Math.pow(10, Math.floor(Math.log10(v))); for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p; return 10 * p; }

// ---------- render ----------
function render() {
  const b = sel();
  writeHash();
  renderKPIs(b); renderAlerts(b); renderCharts(b); renderProjection(b); renderBrandTable(); renderDaily(b);
}

function delta(cur, prev) {
  if (!prev) return '';
  const d = (100 * (cur - prev)) / prev;
  if (!Number.isFinite(d)) return '';
  return `<span class="${d >= 0 ? 'up' : 'down'}">${d >= 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(0)}%</span> vs previous ${dayList(S.from, S.to).length}d`;
}
function renderKPIs(b) {
  const t = totals(b, S.from, S.to);
  const len = dayList(S.from, S.to).length;
  const p = totals(b, addDays(S.from, -len), addDays(S.from, -1));
  const disb = t.fa + t.ra, pdisb = p.fa + p.ra;
  const pr = b.map(projection).reduce((a, x) => ({
    mtd: a.mtd + (Number.isFinite(x.mtd) ? x.mtd : 0),
    proj: a.proj + (Number.isFinite(x.proj) ? x.proj : 0),
    target: a.target + x.target,
  }), { mtd: 0, proj: 0, target: 0 });
  const liveBrands = b.filter((id) => !DATA.brands[id].target_only).length;
  const collPct = pct(t.rec, t.due);
  const floor = DATA.floor_pct || 85;
  const cards = [
    ['Leads', nIN(t.lead), delta(t.lead, p.lead)],
    ['Loans from leads', nIN(t.conv), `Lead → loan <b>${fp(pct(t.conv, t.lead), 2)}</b>`],
    ['Disbursed', inr(disb), delta(disb, pdisb)],
    ['Fresh', inr(t.fa), `${nIN(t.fc)} loans · ${fp(pct(t.fa, disb), 0)} of amount`],
    ['Repeat', inr(t.ra), `${nIN(t.rc)} loans · ${fp(pct(t.ra, disb), 0)} of amount`],
    ['Collection', `<span class="${collPct >= floor ? 'up' : 'down'}">${fp(collPct)}</span>`, `${inr(t.rec)} of ${inr(t.due)} due · floor ${floor}%`],
    ['Unpaid from these dues', inr(Math.max(0, t.due - t.rec)), `${nIN(t.dcnt)} loans fell due in this range`],
    ['Month vs target', fp(pct(pr.mtd, pr.target), 1), `${inr(pr.mtd)} of ${inr(pr.target)} · ${liveBrands}/${b.length} brands have live data · projected ${inr(pr.proj)}`],
  ];
  $('#kpis').innerHTML = cards.map(([k, v, s]) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`).join('');
}

function renderAlerts(b) {
  const out = [];
  const floor = DATA.floor_pct || 85;
  const ageH = (Date.now() - Date.parse(DATA.generated_at)) / 36e5;
  if (ageH > 6) out.push(['bad', `Data is ${ageH.toFixed(0)} hours old. Check the “Update dashboard data” workflow in GitHub Actions.`]);
  for (const id of b) {
    const B = DATA.brands[id];
    if (B.target_only) continue;
    if (B.errors && B.errors.length) out.push(['', `${esc(B.name)}: ${B.errors.length} card(s) could not be read in the last update.`]);
    const t = totals([id], S.from, S.to);
    const c = pct(t.rec, t.due);
    if (t.due > 0 && c < floor - 10) out.push(['bad', `${esc(B.name)}: collection ${fp(c)} in this range, more than 10 points under the ${floor}% floor.`]);
    const pj = projection(id);
    if (pj.target && pj.proj / pj.target < 0.5) out.push(['', `${esc(B.name)}: heading for ${fp(pct(pj.proj, pj.target), 0)} of its ₹${B.target_cr} Cr target; needs ${inr(pj.need)}/day vs ${inr(pj.pace)}/day now.`]);
    const r3 = totals([id], addDays(DATA.today, -3), addDays(DATA.today, -1)), r7 = totals([id], addDays(DATA.today, -10), addDays(DATA.today, -4));
    const c3 = pct(r3.conv, r3.lead), c7 = pct(r7.conv, r7.lead);
    if (r3.lead > 300 && c7 > 0 && c3 < c7 * 0.6) out.push(['', `${esc(B.name)}: lead → loan fell to ${fp(c3, 2)} in the last 3 days from ${fp(c7, 2)} the week before.`]);
  }
  out.sort((a, b) => (a[0] === 'bad' ? 0 : 1) - (b[0] === 'bad' ? 0 : 1));
  const row = ([cls, m]) => `<div class="alert ${cls}">${m}</div>`;
  $('#alerts').innerHTML = out.slice(0, 4).map(row).join('') +
    (out.length > 4 ? `<details><summary class="muted small">Show ${out.length - 4} more alert${out.length - 4 > 1 ? 's' : ''}</summary><div class="alerts">${out.slice(4).map(row).join('')}</div></details>` : '');
}

function renderCharts(b) {
  const sr = series(b, S.from, S.to);
  const L = sr.map((r) => r.date);
  chart($('#chLeads'), L, [{ name: 'Leads', color: 'var(--fresh)', values: sr.map((r) => r.lead) }],
    { name: 'Lead → loan %', color: 'var(--repeat)', values: sr.map((r) => pct(r.conv, r.lead)), fmt: (v) => fp(v, 2) },
    { label: 'Leads per day', yFmt: (v) => (v >= 1e5 ? (v / 1e5).toFixed(1) + 'L' : v >= 1e3 ? (v / 1e3).toFixed(0) + 'k' : nIN(v)), extra: (i) => [`Loans: <b>${nIN(sr[i].conv)}</b>`] });
  chart($('#chDisb'), L, [{ name: 'Fresh', color: 'var(--fresh)', values: sr.map((r) => r.fa / 1e5) }, { name: 'Repeat', color: 'var(--repeat)', values: sr.map((r) => r.ra / 1e5) }], null,
    { label: 'Disbursal per day', yFmt: (v) => nIN(v, 0) + 'L', tipFmt: (v) => '₹' + v.toFixed(2) + ' L', extra: (i) => [`Loans: <b>${nIN(sr[i].fc + sr[i].rc)}</b> (${nIN(sr[i].fc)} fresh)`] });
  const cs = sr.filter((r) => r.date <= DATA.today);
  chart($('#chColl'), cs.map((r) => r.date), [{ name: 'Received', color: 'var(--good)', values: cs.map((r) => r.rec / 1e5) }, { name: 'Still due', color: 'var(--mist)', values: cs.map((r) => Math.max(0, r.due - r.rec) / 1e5) }],
    { name: 'Collection %', color: 'var(--ink)', values: cs.map((r) => pct(r.rec, r.due)), fmt: (v) => fp(v, 1), max: 100 },
    { label: 'Collection by due date', yFmt: (v) => nIN(v, 0) + 'L', tipFmt: (v) => '₹' + v.toFixed(2) + ' L', refLine: DATA.floor_pct || 85, refLabel: `${DATA.floor_pct || 85}% floor` });
}

function renderProjection(b) {
  const rows = b.map((id) => ({ id, ...projection(id) })).filter((r) => r.target || r.mtd).sort((a, c) => c.target - a.target);
  const liveRows = rows.filter((r) => !DATA.brands[r.id].target_only);
  const T = rows.reduce((a, r) => ({
    mtd: a.mtd + (Number.isFinite(r.mtd) ? r.mtd : 0),
    proj: a.proj + (Number.isFinite(r.proj) ? r.proj : 0),
    target: a.target + r.target,
    pace: a.pace + (Number.isFinite(r.pace) ? r.pace : 0),
  }), { mtd: 0, proj: 0, target: 0, pace: 0 });
  const rest = rows[0] ? rows[0].restDays : 0;
  const liveTarget = liveRows.reduce((sum, r) => sum + r.target, 0);
  const need = liveTarget ? Math.max(0, (liveTarget - T.mtd) / (rest + 0.5)) : NaN;
  let h = `<div class="proj-sum">
    <div><span class="muted small">Disbursed (${liveRows.length} live brands)</span><b>${inr(T.mtd)}</b></div>
    <div><span class="muted small">Projected (${liveRows.length} live brands)</span><b>${inr(T.proj)}</b></div>
    <div><span class="muted small">Target (all selected)</span><b>${inr(T.target)}</b></div>
    <div><span class="muted small">Pace / needed (live brands)</span><b>${inr(T.pace)} / ${inr(need)} a day</b></div></div>`;
  for (const r of rows) {
    if (DATA.brands[r.id].target_only) {
      h += `<div class="proj-row"><span>${esc(DATA.brands[r.id].name)}</span><div></div><span class="small">${inr(r.target)} target · no live data</span></div>`;
      continue;
    }
    const max = Math.max(r.target, r.proj, 1);
    h += `<div class="proj-row"><span>${esc(DATA.brands[r.id].name)}</span>
      <div class="proj-track" title="Done ${inr(r.mtd)}, projected ${inr(r.proj)}, target ${inr(r.target)}">
        <div class="proj-fc" style="width:${(100 * r.proj) / max}%"></div><div class="proj-done" style="width:${(100 * r.mtd) / max}%"></div>
        ${r.target ? `<div style="position:absolute;top:-2px;bottom:-2px;width:2px;background:var(--ink);left:${(100 * r.target) / max}%"></div>` : ''}
      </div>
      <span class="small">${inr(r.proj)} · <b class="${r.proj >= r.target ? 'up' : 'down'}">${r.target ? fp(pct(r.proj, r.target), 0) : '—'}</b></span></div>`;
  }
  h += '<p class="muted small">Projection = disbursed so far + today at the larger of today’s amount or the last-7-day daily average + the rest of the month at that average. Dark bar: done; light bar: projected; line: target.</p>';
  $('#proj').innerHTML = h;
}

const COLS = [
  ['name', 'Brand', (r) => `${esc(r.name)}${r.target_only ? ' <span class="muted small">target only · no live data</span>' : ''}`],
  ['lead', 'Leads', (r) => nIN(r.lead)],
  ['conv', 'Loans from leads', (r) => nIN(r.conv)],
  ['cr', 'Lead → loan', (r) => fp(r.cr, 2)],
  ['fa', 'Fresh ₹', (r) => inr(r.fa)],
  ['fc', 'Fresh #', (r) => nIN(r.fc)],
  ['ra', 'Repeat ₹', (r) => inr(r.ra)],
  ['rc', 'Repeat #', (r) => nIN(r.rc)],
  ['total', 'Total ₹', (r) => inr(r.total)],
  ['fs', 'Fresh share', (r) => fp(r.fs, 0)],
  ['tkt', 'Avg ticket', (r) => inr(r.tkt, false)],
  ['due', 'Due', (r) => inr(r.due)],
  ['rec', 'Collected', (r) => inr(r.rec)],
  ['cp', 'Collection %', (r) => `<span class="${r.cp >= (DATA.floor_pct || 85) ? 'up' : 'down'}">${fp(r.cp)}</span>`],
  ['mtd', 'Month to date', (r) => inr(r.mtd)],
  ['target', 'Target', (r) => inr(r.target)],
  ['tp', '% of target', (r) => fp(r.tp, 0)],
  ['proj', 'Projected', (r) => inr(r.proj)],
  ['need', 'Needed / day', (r) => inr(r.need)],
  ['aum', 'AUM excl. 90+', (r) => inr(r.aum)],
];
function brandRows(list) {
  return list.map((id) => {
    const t = totals([id], S.from, S.to), p = projection(id), B = DATA.brands[id];
    const metrics = B.target_only ? Object.fromEntries(Object.keys(t).map((key) => [key, NaN])) : t;
    const total = B.target_only ? NaN : t.fa + t.ra;
    return { id, name: B.name, target_only: B.target_only, ...metrics, cr: pct(metrics.conv, metrics.lead), total, fs: pct(metrics.fa, total), tkt: (metrics.fc + metrics.rc) ? total / (metrics.fc + metrics.rc) : NaN, cp: pct(metrics.rec, metrics.due), mtd: p.mtd, target: p.target, tp: pct(p.mtd, p.target), proj: p.proj, need: p.need, aum: B.aum_excl90 ?? NaN };
  });
}
function renderBrandTable() {
  const q = S.q.toLowerCase();
  const rows = brandRows(sel()).filter((r) => !q || r.name.toLowerCase().includes(q));
  const { key, dir } = S.sort;
  const val = (r) => (Number.isFinite(r[key]) ? r[key] : -1e18);
  rows.sort((a, b) => (key === 'name' ? a.name.localeCompare(b.name) * -dir : (val(b) - val(a)) * -dir));
  const liveCount = rows.filter((r) => !r.target_only).length;
  const sum = rows.reduce((a, r) => { for (const k of ['lead', 'conv', 'fa', 'fc', 'ra', 'rc', 'total', 'due', 'rec', 'mtd', 'target', 'proj', 'need', 'aum']) a[k] = (a[k] || 0) + (Number.isFinite(r[k]) ? r[k] : 0); return a; }, { name: `Total (${rows.length}; ${liveCount} live)` });
  sum.cr = pct(sum.conv, sum.lead); sum.fs = pct(sum.fa, sum.total); sum.tkt = (sum.fc + sum.rc) ? sum.total / (sum.fc + sum.rc) : NaN; sum.cp = pct(sum.rec, sum.due); sum.tp = pct(sum.mtd, sum.target);
  const t = $('#tblBrands');
  t.innerHTML = `<thead><tr>${COLS.map(([k, h]) => `<th data-k="${k}">${h}${k === key ? (dir < 0 ? ' ↓' : ' ↑') : ''}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr class="${r.target_only ? '' : 'clickable'}" data-id="${r.id}">${COLS.map(([, , f]) => `<td>${f(r)}</td>`).join('')}</tr>`).join('')}</tbody>
    <tfoot><tr>${COLS.map(([, , f]) => `<td>${f(sum)}</td>`).join('')}</tr></tfoot>`;
  t.querySelectorAll('th').forEach((th) => th.onclick = () => { const k = th.dataset.k; S.sort = { key: k, dir: S.sort.key === k ? -S.sort.dir : -1 }; renderBrandTable(); });
  t.querySelectorAll('tbody tr.clickable').forEach((tr) => tr.onclick = () => openDrill(tr.dataset.id));
  t._rows = rows; t._sum = sum;
}
function renderDaily(b) {
  const sr = series(b, S.from, S.to).reverse();
  const t = $('#tblDaily');
  t.innerHTML = `<thead><tr><th>Date</th><th>Leads</th><th>Loans from leads</th><th>Lead → loan</th><th>Fresh ₹</th><th>Fresh #</th><th>Repeat ₹</th><th>Repeat #</th><th>Total ₹</th><th>Due</th><th>Collected</th><th>Collection %</th></tr></thead>
  <tbody>${sr.map((r) => `<tr><td>${shortDate(r.date)} <span class="muted small">${new Date(r.date + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' })}</span></td><td>${nIN(r.lead)}</td><td>${nIN(r.conv)}</td><td>${fp(pct(r.conv, r.lead), 2)}</td><td>${inr(r.fa)}</td><td>${nIN(r.fc)}</td><td>${inr(r.ra)}</td><td>${nIN(r.rc)}</td><td>${inr(r.fa + r.ra)}</td><td>${inr(r.due)}</td><td>${inr(r.rec)}</td><td>${fp(pct(r.rec, r.due))}</td></tr>`).join('')}</tbody>`;
  t._series = sr;
}

// ---------- drill-down ----------
function openDrill(id) {
  const B = DATA.brands[id];
  $('#drillTitle').textContent = B.name;
  const sr = series([id], S.from, S.to);
  const months = Object.keys(B.monthly || {}).sort().slice(-6);
  const srcDays = Object.keys((DATA.sources[id] || {})).filter((d) => d >= S.from && d <= S.to).sort();
  const body = $('#drillBody');
  body.innerHTML = `
    <div class="grid2"><div><h3>Disbursal by day</h3><div class="chart" id="dDisb"></div></div>
    <div><h3>Collection by due date</h3><div class="chart" id="dColl"></div></div></div>
    <div class="grid2">
      <div><h3>AUM by DPD bucket</h3><div class="table-wrap"><table><thead><tr><th>Bucket</th><th>Loans</th><th>Loan amount</th><th>Repayment due</th></tr></thead>
        <tbody>${(B.aum || []).map((a) => `<tr><td>${esc(a.bucket)}</td><td>${nIN(a.count)}</td><td>${inr(a.loan)}</td><td>${inr(a.repay)}</td></tr>`).join('')}</tbody></table></div>
        <p class="muted small">AUM excl. 90+: ${inr(B.aum_excl90)}</p></div>
      <div><h3>Monthly trend</h3><div class="table-wrap"><table><thead><tr><th>Month</th><th>Fresh ₹</th><th>Repeat ₹</th><th>Fresh share</th><th>Collection %</th></tr></thead>
        <tbody>${months.map((m) => { const v = B.monthly[m], c = (B.monthly_coll || {})[m]; return `<tr><td>${m}</td><td>${inr(v.fa)}</td><td>${inr(v.ra)}</td><td>${fp(pct(v.fa, v.fa + v.ra), 0)}</td><td>${c ? fp(c.pct) : '—'}</td></tr>`; }).join('')}</tbody></table></div>
        <p class="muted small">Monthly amounts come from the dashboard’s crore-rounded month card.</p></div>
    </div>
    <div><h3>Lead sources ${srcDays.length ? `<select id="srcDay">${srcDays.map((d) => `<option value="${d}">${shortDate(d)}</option>`).reverse().join('')}</select>` : ''}</h3>
      <div id="srcTbl" class="table-wrap"></div></div>`;
  chart($('#dDisb'), sr.map((r) => r.date), [{ name: 'Fresh', color: 'var(--fresh)', values: sr.map((r) => r.fa / 1e5) }, { name: 'Repeat', color: 'var(--repeat)', values: sr.map((r) => r.ra / 1e5) }], null, { yFmt: (v) => nIN(v, 1) + 'L', tipFmt: (v) => '₹' + v.toFixed(2) + ' L' });
  const cs = sr.filter((r) => r.date <= DATA.today);
  chart($('#dColl'), cs.map((r) => r.date), [{ name: 'Received', color: 'var(--good)', values: cs.map((r) => r.rec / 1e5) }, { name: 'Still due', color: 'var(--mist)', values: cs.map((r) => Math.max(0, r.due - r.rec) / 1e5) }],
    { name: 'Collection %', color: 'var(--ink)', values: cs.map((r) => pct(r.rec, r.due)), fmt: (v) => fp(v), max: 100 }, { yFmt: (v) => nIN(v, 1) + 'L', tipFmt: (v) => '₹' + v.toFixed(2) + ' L', refLine: DATA.floor_pct || 85, refLabel: 'floor' });
  const showSrc = (d) => {
    const list = (DATA.sources[id] || {})[d] || [];
    $('#srcTbl').innerHTML = list.length ? `<table><thead><tr><th>Source</th><th>Leads</th><th>Loans</th><th>Lead → loan</th></tr></thead><tbody>${list.map(([s, l, c]) => `<tr><td>${esc(s)}</td><td>${nIN(l)}</td><td>${nIN(c)}</td><td>${fp(pct(c, l), 2)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No source detail kept for this range (sources are kept for the last 14 days).</p>';
  };
  if (srcDays.length) { const s = $('#srcDay'); s.onchange = () => showSrc(s.value); showSrc(s.value); } else showSrc(null);
  $('#drill').showModal();
}

// ---------- CSV ----------
function csv(name, header, rows) {
  const q = (v) => { const s = v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v)) ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const blob = new Blob([[header, ...rows].map((r) => r.map(q).join(',')).join('\n')], { type: 'text/csv' });
  const a = el('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove();
}

// ---------- controls ----------
function setPreset(p) {
  const t = DATA.today;
  if (p === 'today') { S.from = S.to = t; }
  else if (p === 'yesterday') { S.from = S.to = addDays(t, -1); }
  else if (p === '7d') { S.from = addDays(t, -6); S.to = t; }
  else if (p === 'mtd') { S.from = monthStart(t); S.to = t; }
  else if (p === 'lm') { const lmEnd = addDays(monthStart(t), -1); S.from = monthStart(lmEnd); S.to = lmEnd; }
  document.querySelectorAll('.presets button').forEach((b) => b.classList.toggle('on', b.dataset.preset === p));
  syncDates(); render();
}
function syncDates() { $('#from').value = S.from; $('#to').value = S.to; }
function writeHash() { const h = `from=${S.from}&to=${S.to}&b=${[...S.brands].join(',')}`; if (location.hash.slice(1) !== h) history.replaceState(null, '', '#' + h); }
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (p.get('from')) S.from = p.get('from');
  if (p.get('to')) S.to = p.get('to');
  if (p.get('b')) S.brands = new Set(p.get('b').split(',').filter((b) => DATA.brands[b]));
}
function renderChips() {
  const host = $('#brandChips');
  const all = ids();
  host.innerHTML = `<button data-b="__all" class="${S.brands.size === all.length ? 'on' : ''}">All brands</button>` + all.map((b) => `<button data-b="${b}" class="${S.brands.has(b) ? 'on' : ''}">${esc(DATA.brands[b].name)}${DATA.brands[b].target_only ? ' <span class="muted small">target only</span>' : ''}</button>`).join('');
  host.querySelectorAll('button').forEach((btn) => btn.onclick = (e) => {
    const b = btn.dataset.b;
    if (b === '__all') S.brands = new Set(S.brands.size === all.length ? [] : all);
    else if (e.shiftKey || e.metaKey || e.ctrlKey) S.brands = new Set([b]);
    else S.brands.has(b) ? S.brands.delete(b) : S.brands.add(b);
    store.set('brands', [...S.brands]);
    renderChips(); render();
  });
}
function applyTheme(t) { document.documentElement.dataset.theme = t; store.set('theme', t); const b = $('#themeBtn'); if (b) b.textContent = t === 'dark' ? 'Light mode' : 'Dark mode'; }

function start(data) {
  DATA = data;
  applyTheme(store.get('theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  const saved = store.get('brands', null);
  const liveIds = ids().filter((id) => !DATA.brands[id].target_only);
  const initialBrands = saved && saved.length ? [...saved] : ids();
  if (saved && liveIds.length && liveIds.every((id) => saved.includes(id))) {
    initialBrands.push(...ids().filter((id) => DATA.brands[id].target_only));
  }
  S.brands = new Set(initialBrands.filter((b) => DATA.brands[b]));
  S.from = monthStart(DATA.today); S.to = DATA.today;
  readHash();
  $('#app').hidden = false;
  const gen = new Date(DATA.generated_at);
  $('#updated').textContent = `Updated ${gen.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: DATA.timezone || 'Asia/Kolkata' })} IST · ${ids().length} brands`;
  document.querySelectorAll('.presets button').forEach((b) => b.onclick = () => setPreset(b.dataset.preset));
  $('#from').onchange = () => { S.from = $('#from').value; if (S.from > S.to) S.to = S.from; document.querySelectorAll('.presets button').forEach((b) => b.classList.remove('on')); syncDates(); render(); };
  $('#to').onchange = () => { S.to = $('#to').value; if (S.to < S.from) S.from = S.to; document.querySelectorAll('.presets button').forEach((b) => b.classList.remove('on')); syncDates(); render(); };
  $('#themeBtn').onclick = () => { applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'); render(); };
  $('#search').oninput = (e) => { S.q = e.target.value; renderBrandTable(); };
  $('#drillClose').onclick = () => $('#drill').close();
  $('#csvBrands').onclick = () => { const t = $('#tblBrands'); const keys = COLS.map((c) => c[0]); csv(`brands_${S.from}_${S.to}.csv`, COLS.map((c) => c[1]), [...t._rows, t._sum].map((r) => keys.map((k) => (typeof r[k] === 'number' ? Math.round(r[k] * 100) / 100 : r[k])))); };
  $('#csvDaily').onclick = () => csv(`daily_${S.from}_${S.to}.csv`, ['date', 'leads', 'loans_from_leads', 'fresh_amt', 'fresh_count', 'repeat_amt', 'repeat_count', 'due', 'collected'], $('#tblDaily')._series.map((r) => [r.date, r.lead, r.conv, r.fa, r.fc, r.ra, r.rc, r.due, r.rec]));
  window.addEventListener('hashchange', () => { readHash(); syncDates(); renderChips(); render(); });
  syncDates(); renderChips(); render();
}

load();
})();
