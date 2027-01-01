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

test('toolbar shows available plan credits or the balance of an active extra route', () => {
    const badge = vm.runInNewContext(source.slice(start, end) + '\nquotaBadgeCredits');
    const wallet = { kind: 'extra', available: true, balance: 217.01 };
    const copilot = { ...long, unit: 'credits', limit: 500, used: 80 };
    assert.equal(badge(summarize([short, long, wallet], true, now)), null);
    assert.equal(badge(summarize([copilot], undefined, now)), 420);
    assert.equal(badge(summarize([{ ...copilot, used: 500, usedPercent: 100 }], undefined, now), now), 0);
    assert.equal(badge(summarize([wallet], undefined, now)), null);
    assert.equal(badge(summarize([short, wallet], false, now)), 217.01);
    for (const window of [short, long]) {
        const exhausted = { ...window, usedPercent: 100 };
        assert.equal(badge(summarize([exhausted, wallet], undefined, now)), 217.01);
        assert.equal(badge(summarize([exhausted, { ...wallet, available: false }], undefined, now)), null);
    }
    assert.equal(badge(summarize([{ ...short, usedPercent: 100 }, wallet], undefined, now + 301000)), null);
});

test('toolbar shows the closest current limit or the percentage of usable extra capacity', () => {
    const remaining = vm.runInNewContext(source.slice(start, end) + '\nquotaBadgeRemaining');
    const exhausted = { ...long, usedPercent: 100 };
    const extra = { kind: 'extra', available: true, usedPercent: 17 };
    assert.equal(remaining(summarize([short, long], true, now), true, now), 65);
    const fresh = { ...short, usedPercent: 0 };
    const weekly = { ...long, usedPercent: 15 };
    assert.equal(remaining(summarize([weekly, fresh], true, now), true, now), 100);
    assert.equal(remaining(summarize([weekly], true, now), true, now), 85);
    assert.equal(remaining(summarize([weekly, { ...short, usedPercent: 100 }], true, now), true, now), 0);
    assert.equal(remaining(summarize([short, exhausted], undefined, now), undefined, now), 0);
    assert.equal(remaining(summarize([short, exhausted, extra], undefined, now), undefined, now), 83);
    assert.equal(remaining(summarize([short], undefined, now + 301000), undefined, now + 301000), null);
    assert.equal(remaining(summarize([{ kind: 'long', unlimited: true }], undefined, now), undefined, now), null);
});
