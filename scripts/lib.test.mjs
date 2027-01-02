import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { collect } from './lib.mjs';

test('target-only brands keep their target without attempting live data fetches', async () => {
  const cfg = JSON.parse(await readFile(new URL('../config/brands.json', import.meta.url), 'utf8'));
  const targetOnly = cfg.brands.filter((brand) => brand.target_only);
  const targetTotal = cfg.brands.reduce((sum, brand) => sum + brand.target_cr, 0);
  assert.equal(targetOnly.length, 5);
  assert.equal(targetTotal, 211);

  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    return { ok: true, json: async () => ({ dashcards: [] }) };
  };
  try {
    const data = await collect({
      timezone: 'UTC',
      marketing_dashboard: { uuid: 'marketing', param_ids: {} },
      brands: targetOnly,
    }, { base: 'https://metabase.test', leadDays: ['2027-01-02'] });
    assert.deepEqual(data.brand_order, targetOnly.map((brand) => brand.id));
    assert.equal(data.brands_read, 0);
    for (const brand of targetOnly) {
      assert.equal(data.brands[brand.id].target_only, true);
      assert.equal(data.brands[brand.id].target_cr, brand.target_cr);
      assert.equal(data.brands[brand.id].mtd_disb, null);
      assert.deepEqual(data.brands[brand.id].errors, []);
      assert.deepEqual(data.daily[brand.id], {});
    }
    assert.deepEqual(requests, ['https://metabase.test/api/public/dashboard/marketing']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
