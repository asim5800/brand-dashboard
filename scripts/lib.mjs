// Core logic: read Metabase public dashboards and turn them into one daily dataset.
// No imports on purpose: the same code runs in Node 18+ (GitHub Actions / EC2) and in a browser.

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');

export function num(v) {
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const s = String(v).replace(/[₹,%\s]/g, '');
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}

// "01-Dec-2026", "01 Dec 2026", "2026-12-01", "2026-12-01T00:00:00Z" -> "2026-12-01"
export function parseDate(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[-\s/]([A-Za-z]{3})[A-Za-z]*[-\s/,]+(\d{4})$/);
  if (m && MONTHS[m[2].toLowerCase()]) return `${m[3]}-${pad(MONTHS[m[2].toLowerCase()])}-${pad(m[1])}`;
  return null;
}

// "November  2026", "Nov 2026", "2026-11" -> "2026-11"
export function parseMonth(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}`;
  m = s.match(/^([A-Za-z]{3})[A-Za-z]*\s+(\d{4})$/);
  if (m && MONTHS[m[1].toLowerCase()]) return `${m[2]}-${pad(MONTHS[m[1].toLowerCase()])}`;
  return null;
}

export function todayIn(tz = 'Asia/Kolkata', d = new Date()) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  return p; // YYYY-MM-DD
}

export function daysBetween(from, to) {
  const out = [];
  const d = new Date(from + 'T00:00:00Z');
  const end = new Date(to + 'T00:00:00Z');
  while (d <= end) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}

const isTotalRow = (v) => /^(grand\s*)?total$/i.test(String(v ?? '').trim());

function colIndex(cols, ...patterns) {
  for (const p of patterns) {
    const i = cols.findIndex((c) => (p instanceof RegExp ? p.test(c) : c === p));
    if (i >= 0) return i;
  }
  return -1;
}

// Decide what a card is from its column names (both brand dashboard layouts are handled).
export function classify(name, display, colsRaw) {
  const cols = colsRaw.map((c) => String(c).toLowerCase().trim());
  const has = (c) => cols.includes(c);
  const n = String(name || '').toLowerCase();
  if (display === 'scalar') {
    if (/mtd/.test(n)) return 'mtd';
    if (/aum/.test(n)) return 'aum_card';
    return null;
  }
  if (has('month')) {
    if (has('fresh case #')) return 'monthly_disb_a';
    if (has('reloan cases amt')) return 'monthly_disb_b';
    if ((has('loan amt received') || has('closed loan amount')) && has('collection %')) return 'monthly_coll';
    return null;
  }
  if ((has('date') || has('day')) && has('fresh case #')) return 'daily_disb_a';
  if ((has('day') || has('date')) && has('reloan cases amt')) return 'daily_disb_b';
  if (has('due date') && has('loan amt received')) return 'daily_coll_a';
  if (has('date') && has('closed loan amount') && has('total loan amount due')) return 'daily_coll_b';
  if (has('dpd') || has('dpd_bucket')) return /dpd report/.test(n) ? 'dpd_report' : 'aum_table';
  return null;
}

export function parseCard(kind, colsRaw, rows) {
  const cols = colsRaw.map((c) => String(c).toLowerCase().trim());
  const ix = (...p) => colIndex(cols, ...p);
  const out = {};
  if (kind === 'mtd' || kind === 'aum_card') return num(rows?.[0]?.[0]);

  if (kind === 'daily_disb_a' || kind === 'daily_disb_b') {
    const a = kind === 'daily_disb_a';
    const iD = ix('date', 'day');
    const iFC = a ? ix('fresh case #') : ix('new cases count');
    const iFA = a ? ix(/^fresh loan amt/) : ix('new cases amt');
    const iRC = a ? ix('repeat case #') : ix('reloan cases count');
    const iRA = a ? ix(/^repeat loan amt/) : ix('reloan cases amt');
    for (const r of rows) {
      const d = parseDate(r[iD]);
      if (!d) continue;
      const v = { fc: num(r[iFC]), fa: num(r[iFA]), rc: num(r[iRC]), ra: num(r[iRA]) };
      const p = out[d] || { fc: 0, fa: 0, rc: 0, ra: 0 };
      out[d] = { fc: p.fc + v.fc, fa: p.fa + v.fa, rc: p.rc + v.rc, ra: p.ra + v.ra };
    }
    return out;
  }

  if (kind === 'daily_coll_a' || kind === 'daily_coll_b') {
    const a = kind === 'daily_coll_a';
    const iD = a ? ix('due date') : ix('date');
    const iDue = a ? ix('total loan amt due') : ix('total loan amount due');
    const iRec = a ? ix('loan amt received') : ix('closed loan amount');
    const iCnt = a ? ix('loan count') : ix('total cases');
    for (const r of rows) {
      const d = parseDate(r[iD]);
      if (!d) continue;
      out[d] = { due: num(r[iDue]), rec: num(r[iRec]), dcnt: num(r[iCnt]) };
    }
    return out;
  }

  if (kind === 'monthly_disb_a' || kind === 'monthly_disb_b') {
    const a = kind === 'monthly_disb_a';
    const iM = ix('month');
    const iFC = a ? ix('fresh case #') : ix('new count');
    const iFA = a ? ix(/^fresh loan amt/) : ix('new cases amt');
    const iRC = a ? ix('repeat case #') : ix('reloan count');
    const iRA = a ? ix(/^repeat loan amt/) : ix('reloan cases amt');
    for (const r of rows) {
      const m = parseMonth(r[iM]);
      if (!m) continue;
      // these cards report amounts in crore
      out[m] = { fc: num(r[iFC]), fa: Math.round(num(r[iFA]) * 1e7), rc: num(r[iRC]), ra: Math.round(num(r[iRA]) * 1e7) };
    }
    return out;
  }

  if (kind === 'monthly_coll') {
    const iM = ix('month');
    const iDue = ix('total loan amt due', 'total loan amount due');
    const iRec = ix('loan amt received', 'closed loan amount');
    const iP = ix('collection %');
    const iPF = ix('collection % fresh');
    const iPR = ix('collection % reloan');
    for (const r of rows) {
      const m = parseMonth(r[iM]);
      if (!m) continue;
      out[m] = { due: num(r[iDue]), rec: num(r[iRec]), pct: num(r[iP]) };
      if (iPF >= 0 && r[iPF] !== null && r[iPF] !== '') out[m].pct_f = num(r[iPF]);
      if (iPR >= 0 && r[iPR] !== null && r[iPR] !== '') out[m].pct_r = num(r[iPR]);
    }
    return out;
  }

  if (kind === 'aum_table' || kind === 'dpd_report') {
    const iB = ix('dpd', 'dpd_bucket');
    const iC = ix('count', 'cases_count');
    const iL = ix('sum of loan amount', 'sum_of_loan_amount');
    const iR = ix('sum of repayment amount', 'sum_of_repayment_amount');
    const list = [];
    for (const r of rows) {
      if (isTotalRow(r[iB])) continue;
      list.push({ bucket: String(r[iB]).trim(), count: num(r[iC]), loan: Math.round(num(r[iL])), repay: Math.round(num(r[iR])) });
    }
    return list;
  }
  return null;
}

// Lead card (marketing dashboard): one row per source.
export function parseLeadCard(colsRaw, rows) {
  const cols = colsRaw.map((c) => String(c).toLowerCase().trim());
  const iT = cols.findIndex((c) => /total/.test(c));
  const iC = cols.findIndex((c) => /convert.*(count|#)/.test(c));
  let lead = 0, conv = 0;
  const sources = [];
  for (const r of rows) {
    if (isTotalRow(r[0])) continue;
    const l = num(r[iT]);
    const c = iC >= 0 ? num(r[iC]) : 0;
    lead += l; conv += c;
    if (l > 0) sources.push([String(r[0] ?? 'Unknown'), l, c]);
  }
  sources.sort((a, b) => b[1] - a[1]);
  return { lead, conv, sources };
}

async function getJSON(url, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) { last = e; await new Promise((res) => setTimeout(res, 1500 * (i + 1))); }
  }
  throw new Error(`${url}: ${last && last.message}`);
}

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

// Read one brand dashboard and every card on it we understand.
export async function readBrand(base, brand, log = () => {}) {
  const dash = await getJSON(`${base}/api/public/dashboard/${brand.dashboard}`);
  const cards = [];
  const seen = new Set();
  for (const dc of dash.dashcards || []) {
    if (!dc.card || !dc.card.id || seen.has(dc.card.id)) continue;
    seen.add(dc.card.id);
    cards.push(dc);
  }
  const res = { errors: [] };
  await pool(cards, 4, async (dc) => {
    try {
      const r = await getJSON(`${base}/api/public/dashboard/${brand.dashboard}/dashcard/${dc.id}/card/${dc.card.id}?parameters=%5B%5D`);
      if (!r.data) return;
      const cols = r.data.cols.map((c) => c.display_name);
      const kind = classify(dc.card.name, dc.card.display, cols);
      if (!kind) return;
      if (kind === 'aum_table' && res.aum_table) return;
      res[kind] = parseCard(kind, cols, r.data.rows);
    } catch (e) { res.errors.push(`${dc.card.name}: ${e.message}`); }
  });
  log(`${brand.name}: ${Object.keys(res).filter((k) => k !== 'errors').join(', ')}${res.errors.length ? ' | errors: ' + res.errors.length : ''}`);
  return res;
}

// Leads per brand per day from the marketing dashboard.
export async function readLeads(base, cfg, brands, days, log = () => {}) {
  const md = cfg.marketing_dashboard;
  const dash = await getJSON(`${base}/api/public/dashboard/${md.uuid}`);
  const byName = {};
  for (const dc of dash.dashcards || []) if (dc.card && dc.card.name) byName[dc.card.name.trim().toLowerCase()] = dc;
  const jobs = [];
  for (const b of brands) {
    if (b.target_only) continue;
    const dc = byName[String(b.marketing_card || '').trim().toLowerCase()];
    if (!dc) { log(`${b.name}: no lead card named "${b.marketing_card}"`); continue; }
    for (const d of days) jobs.push({ b, dc, d });
  }
  const out = {};
  const p = md.param_ids;
  await pool(jobs, 6, async ({ b, dc, d }) => {
    const params = [{ id: p.lead_from, value: d }, { id: p.lead_to, value: d }];
    if (md.fresh_leads_only) params.push({ id: p.is_reloan_case, value: ['false'] });
    const url = `${base}/api/public/dashboard/${md.uuid}/dashcard/${dc.id}/card/${dc.card.id}?parameters=${encodeURIComponent(JSON.stringify(params))}`;
    try {
      const r = await getJSON(url);
      if (!r.data) return;
      (out[b.id] ||= {})[d] = parseLeadCard(r.data.cols.map((c) => c.display_name), r.data.rows);
    } catch (e) { log(`${b.name} leads ${d}: ${e.message}`); }
  });
  return out;
}

// Build the dataset, merging into the previous one so history is kept.
export async function collect(cfg, { base, prev = null, leadDays, sourceDays = 14, log = () => {} }) {
  const tz = cfg.timezone || 'Asia/Kolkata';
  const today = todayIn(tz);
  const data = prev && prev.version === 1 ? JSON.parse(JSON.stringify(prev)) : { version: 1, brands: {}, daily: {}, sources: {} };
  data.timezone = tz;
  data.floor_pct = cfg.collection_floor_pct ?? 85;
  const brands = cfg.brands;

  const raw = await pool(brands, 3, (b) => b.target_only
    ? Promise.resolve({ errors: [] })
    : readBrand(base, b, log).catch((e) => ({ errors: [e.message] })));
  data.brands_read = raw.filter((r) => r && (r.mtd !== undefined || r.daily_disb_a || r.daily_disb_b)).length;
  brands.forEach((b, i) => {
    const r = raw[i];
    const prevB = data.brands[b.id] || {};
    data.brands[b.id] = {
      name: b.name,
      target_cr: b.target_cr ?? null,
      target_only: Boolean(b.target_only),
      mtd_disb: r.mtd ?? prevB.mtd_disb ?? null,
      aum_excl90: r.aum_card ?? prevB.aum_excl90 ?? null,
      aum: r.aum_table || prevB.aum || [],
      monthly: { ...(prevB.monthly || {}), ...(r.monthly_disb_a || r.monthly_disb_b || {}) },
      monthly_coll: { ...(prevB.monthly_coll || {}), ...(r.monthly_coll || {}) },
      errors: r.errors || [],
    };
    const day = (data.daily[b.id] ||= {});
    const disb = r.daily_disb_a || r.daily_disb_b || {};
    for (const [d, v] of Object.entries(disb)) day[d] = { ...(day[d] || {}), ...v };
    const coll = r.daily_coll_a || r.daily_coll_b || {};
    for (const [d, v] of Object.entries(coll)) day[d] = { ...(day[d] || {}), ...v };
  });

  const days = leadDays || daysBetween(today.slice(0, 8) + '01', today);
  let leads = {};
  try { leads = await readLeads(base, cfg, brands, days, log); } catch (e) { log(`Leads skipped: ${e.message}`); data.lead_error = e.message; }
  const keepFrom = new Date(Date.parse(today + 'T00:00:00Z') - (sourceDays - 1) * 864e5).toISOString().slice(0, 10);
  for (const [bid, byDay] of Object.entries(leads)) {
    const day = (data.daily[bid] ||= {});
    const src = (data.sources[bid] ||= {});
    for (const [d, v] of Object.entries(byDay)) {
      day[d] = { ...(day[d] || {}), lead: v.lead, conv: v.conv };
      src[d] = v.sources.slice(0, 25);
    }
    for (const d of Object.keys(src)) if (d < keepFrom) delete src[d];
  }

  data.generated_at = new Date().toISOString();
  data.today = today;
  data.brand_order = brands.map((b) => b.id);
  return data;
}
