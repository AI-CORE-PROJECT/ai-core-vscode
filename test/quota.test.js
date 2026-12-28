const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '../media/chat.js'), 'utf8');
const start = source.indexOf('function quotaPercent(');
const end = source.indexOf('function quotaReset(');
const summarize = vm.runInNewContext(source.slice(start, end) + '\nquotaSummary');
const now = 1767000000000;
const short = { kind: 'short', usedPercent: 35, resetsAt: now / 1000 + 300 };
const long = { kind: 'long', usedPercent: 48 };

test('short and long quotas keep their own horizons', () => {
    const result = summarize([long, short], undefined, now);
    assert.equal(result.route, 'short');
    assert.equal(result.remaining, 65);
    assert.equal(result.rows.get('long').usedPercent, 48);
});

test('exhausted included quota uses only confirmed extra capacity', () => {
    const exhausted = { ...long, usedPercent: 100 };
    assert.equal(summarize([short, exhausted], undefined, now).available, null);
    assert.equal(summarize([short, exhausted, { kind: 'extra', available: false }], undefined, now).available, false);
    const result = summarize([short, exhausted, { kind: 'extra', available: true, balance: 40 }], undefined, now);
    assert.equal(result.route, 'extra');
    assert.equal(result.remaining, null);
});

test('monthly-only, unlimited and expired readings do not invent short quota', () => {
    const monthly = summarize([long], undefined, now);
    assert.equal(monthly.route, 'long');
    assert.equal(monthly.rows.has('short'), false);
    assert.equal(summarize([{ kind: 'long', unlimited: true }], undefined, now).remaining, null);
    const stale = summarize([short, long], undefined, now + 301000);
    assert.equal(stale.available, null);
    assert.equal(stale.remaining, null);
});

test('quota badge counts reported credits and falls back to fresh percentages', () => {
    const badge = vm.runInNewContext(source.slice(start, end) + '\nquotaBadgeMetric');
    const wallet = { kind: 'extra', available: true, balance: 217.01 };
    const copilot = { ...long, unit: 'credits', limit: 500, used: 80 };
    assert.equal(badge(summarize([short, long, wallet], undefined, now).rows, now).value, 217.01);
    assert.equal(badge(summarize([copilot], undefined, now).rows, now).value, 420);
    assert.equal(badge(summarize([short, long], undefined, now).rows, now).value, 52);
    assert.equal(badge(summarize([short], undefined, now).rows, now + 301000), null);
    assert.equal(badge(summarize([{ ...wallet, balance: 0, available: false }], undefined, now).rows, now).value, 0);
});
