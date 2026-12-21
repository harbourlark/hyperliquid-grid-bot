import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCliArgs } from '../src/args.js';
import { depthAhead, pairProfits, placementOf, previewLevels, topOfBook, type BookSnapshot, type FeeRates } from '../src/book.js';
import { assertWithinCap, checkStop, fitsCap, totalNotionalUsd } from '../src/risk.js';

const book: BookSnapshot = {
  bids: [
    { px: '100.0', sz: '2', n: 3 },
    { px: '99.5', sz: '3', n: 2 },
    { px: '99.0', sz: '5', n: 4 },
  ],
  asks: [
    { px: '100.2', sz: '1', n: 1 },
    { px: '100.5', sz: '4', n: 2 },
    { px: '101.0', sz: '6', n: 5 },
  ],
};

const fees: FeeRates = { maker: 0.00015, taker: 0.00045, source: 'base schedule' };

test('top of book reports spread in price and basis points', () => {
  const top = topOfBook(book);
  assert.equal(top.bestBid, 100);
  assert.equal(top.bestAsk, 100.2);
  assert.ok(Math.abs(top.spread - 0.2) < 1e-9);
  assert.ok(Math.abs(top.spreadBps - 19.98001998) < 1e-6);
  assert.equal(top.bidDepthUsd, 200 + 298.5 + 495);
  assert.throws(() => topOfBook({ bids: [], asks: book.asks }), /no bids or no asks/);
});

test('post-only placement detects orders that would cross the spread', () => {
  const top = topOfBook(book);
  assert.equal(placementOf('buy', 99.5, top), 'rests');
  assert.equal(placementOf('buy', 100.2, top), 'crosses');
  assert.equal(placementOf('sell', 100.5, top), 'rests');
  assert.equal(placementOf('sell', 100, top), 'crosses');
});

test('depth ahead sums same side liquidity at equal or better prices', () => {
  assert.deepEqual(depthAhead('buy', 99.5, book), { size: 5, usd: 200 + 298.5 });
  assert.deepEqual(depthAhead('sell', 100.5, book), { size: 5, usd: 100.2 + 402 });
  assert.deepEqual(depthAhead('buy', 98, book), { size: 10, usd: 200 + 298.5 + 495 });
});

test('level preview includes notional, depth ahead and fee estimates', () => {
  const levels = previewLevels(
    [
      { level: 1, side: 'buy', price: '99', size: '0.5' },
      { level: 3, side: 'sell', price: '101', size: '0.5' },
    ],
    book,
    fees,
  );
  assert.equal(levels[0]!.notionalUsd, 49.5);
  assert.equal(levels[0]!.placement, 'rests');
  assert.ok(Math.abs(levels[0]!.makerFeeUsd - 49.5 * 0.00015) < 1e-12);
  assert.ok(Math.abs(levels[0]!.takerFeeUsd - 49.5 * 0.00045) < 1e-12);
  assert.equal(levels[1]!.depthAheadSize, 11);
});

test('pair profits subtract maker and taker fees from the gross grid profit', () => {
  const pairs = pairProfits(
    [
      { level: 0, side: 'buy', price: '99', size: '1' },
      { level: 1, side: 'buy', price: '100', size: '1' },
      { level: 3, side: 'sell', price: '102', size: '1' },
    ],
    fees,
  );
  assert.equal(pairs.length, 1);
  const pair = pairs[0]!;
  assert.equal(pair.fromLevel, 0);
  assert.equal(pair.toLevel, 1);
  assert.ok(Math.abs(pair.grossUsd - 1) < 1e-9);
  assert.ok(Math.abs(pair.makerFeesUsd - 199 * 0.00015) < 1e-9);
  assert.ok(Math.abs(pair.netMakerUsd - (1 - 199 * 0.00015)) < 1e-9);
  assert.ok(Math.abs(pair.netTakerUsd - (1 - 199 * 0.00045)) < 1e-9);
});

test('safety stops trigger at or beyond the configured bounds', () => {
  assert.equal(checkStop('95', { stopBelow: '95', stopAbove: '110' })?.bound, 'below');
  assert.equal(checkStop('110.5', { stopBelow: '95', stopAbove: '110' })?.bound, 'above');
  assert.equal(checkStop('100', { stopBelow: '95', stopAbove: '110' }), undefined);
  assert.equal(checkStop('90', {}), undefined);
});

test('exposure cap checks initial orders and counter orders', () => {
  const orders = [
    { level: 0, side: 'buy' as const, price: '100', size: '0.5' },
    { level: 2, side: 'sell' as const, price: '110', size: '0.5' },
  ];
  assert.equal(totalNotionalUsd(orders), 105);
  assert.doesNotThrow(() => assertWithinCap(orders, 105));
  assert.throws(() => assertWithinCap(orders, 100), /max-notional-usd/);
  assert.doesNotThrow(() => assertWithinCap(orders, undefined));
  assert.equal(fitsCap([orders[0]!], orders[1]!, 105), true);
  assert.equal(fitsCap([orders[0]!], orders[1]!, 104), false);
  assert.equal(fitsCap([orders[0]!], orders[1]!, undefined), true);
});

test('new flags parse and reject conflicting combinations', () => {
  const plan = parseCliArgs(['plan', 'ETH', '--lower', '1400', '--upper', '1600', '--grids', '8', '--notional', '20', '--book', '--export', 'plan.json', '--max-notional-usd', '300']);
  assert.equal(plan.command, 'plan');
  if (plan.command === 'plan') {
    assert.equal(plan.book, true);
    assert.equal(plan.exportPath, 'plan.json');
    assert.equal(plan.maxNotionalUsd, 300);
  }
  const run = parseCliArgs(['run', 'ETH', '--lower', '1400', '--upper', '1600', '--grids', '8', '--notional', '20', '--dry-run', '--stop-below', '1350', '--stop-above', '1650']);
  if (run.command === 'run') {
    assert.equal(run.live, false);
    assert.equal(run.stopBelow, '1350');
    assert.equal(run.stopAbove, '1650');
    assert.equal(run.book, false);
  }
  const base = ['ETH', '--lower', '1400', '--upper', '1600', '--grids', '8', '--notional', '20'];
  assert.throws(() => parseCliArgs(['run', ...base, '--dry-run', '--live']), /either --dry-run or --live/);
  assert.throws(() => parseCliArgs(['run', ...base, '--stop-below', '1700', '--stop-above', '1650']), /lower than/);
  assert.throws(() => parseCliArgs(['run', ...base, '--export', 'plan.json']), /--export applies to plan/);
  assert.throws(() => parseCliArgs(['plan', ...base, '--stop-below', '1300']), /apply to run/);
  assert.throws(() => parseCliArgs(['plan', ...base, '--max-notional-usd', 'abc']), /positive number/);
  assert.throws(() => parseCliArgs(['plan', ...base, '--max-notional-usd=0']), /positive number/);
});
