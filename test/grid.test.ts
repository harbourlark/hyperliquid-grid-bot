import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCliArgs } from '../src/args.js';
import { buildLevels, counterOrder, planInitialOrders, sizeForLevel } from '../src/grid.js';
import { formatPrice, formatSize } from '../src/precision.js';

test('arithmetic levels are evenly spaced and include both ends', () => {
  const levels = buildLevels({ lower: '80000', upper: '90000', grids: 10, spacing: 'arithmetic' }, 5);
  assert.equal(levels.length, 11);
  assert.equal(levels[0]!.price, '80000');
  assert.equal(levels[5]!.price, '85000');
  assert.equal(levels[10]!.price, '90000');
});

test('geometric levels keep an even percentage step', () => {
  const levels = buildLevels({ lower: '100', upper: '200', grids: 4, spacing: 'geometric' }, 2);
  const ratios = levels.slice(1).map((level, i) => Number(level.price) / Number(levels[i]!.price));
  for (const ratio of ratios) {
    assert.ok(Math.abs(ratio - ratios[0]!) < 0.001, `ratio ${ratio}`);
  }
  assert.equal(levels[4]!.price, '200');
});

test('levels that collapse to one tick are rejected', () => {
  assert.throws(() => buildLevels({ lower: '1.00001', upper: '1.00002', grids: 5, spacing: 'arithmetic' }, 0));
});

test('neutral grid places buys below mid and sells above mid', () => {
  const levels = buildLevels({ lower: '80000', upper: '90000', grids: 10, spacing: 'arithmetic' }, 5);
  const orders = planInitialOrders(levels, '85000', 'neutral', { size: '0.001' }, 5);
  assert.ok(orders.filter((o) => o.side === 'buy').every((o) => Number(o.price) < 85000));
  assert.ok(orders.filter((o) => o.side === 'sell').every((o) => Number(o.price) > 85000));
  assert.equal(orders.length, 10);
});

test('long grid places buys only', () => {
  const levels = buildLevels({ lower: '80000', upper: '90000', grids: 10, spacing: 'arithmetic' }, 5);
  const orders = planInitialOrders(levels, '85000', 'long', { notional: '50' }, 5);
  assert.ok(orders.length > 0 && orders.every((o) => o.side === 'buy'));
});

test('counter orders step one level in the opposite direction', () => {
  const levels = buildLevels({ lower: '80000', upper: '90000', grids: 10, spacing: 'arithmetic' }, 5);
  const sell = counterOrder({ level: 3, side: 'buy', size: '0.001' }, levels);
  assert.deepEqual(sell, { level: 4, side: 'sell', price: levels[4]!.price, size: '0.001' });
  const buy = counterOrder({ level: 4, side: 'sell', size: '0.001' }, levels);
  assert.deepEqual(buy, { level: 3, side: 'buy', price: levels[3]!.price, size: '0.001' });
  assert.equal(counterOrder({ level: 10, side: 'buy', size: '0.001' }, levels), undefined);
  assert.equal(counterOrder({ level: 0, side: 'sell', size: '0.001' }, levels), undefined);
});

test('orders below the 10 USD minimum notional are rejected', () => {
  assert.throws(() => sizeForLevel({ index: 0, price: '85000' }, { size: '0.00001' }, 5), /minimum/);
});

test('price and size formatting follow Hyperliquid rules', () => {
  assert.equal(formatPrice('85123.456', 5), '85123');
  assert.equal(formatPrice('3123.456', 4), '3123.5');
  assert.equal(formatSize('0.123456', 5), '0.12345');
});

test('argument parsing defaults to dry-run and validates input', () => {
  const parsed = parseCliArgs(['run', 'BTC', '--lower', '80000', '--upper', '90000', '--grids', '10', '--notional', '20']);
  assert.equal(parsed.command, 'run');
  if (parsed.command === 'run') {
    assert.equal(parsed.live, false);
    assert.equal(parsed.mode, 'neutral');
    assert.equal(parsed.spacing, 'arithmetic');
    assert.equal(parsed.cancelOnExit, true);
  }
  assert.throws(() => parseCliArgs(['plan', 'BTC', '--lower', '80000', '--upper', '90000', '--grids', '10']));
  assert.throws(() => parseCliArgs(['plan', 'BTC', '--lower', '80000', '--upper', '90000', '--grids', '10', '--size', '1', '--notional', '20']));
  assert.throws(() => parseCliArgs(['plan', 'BTC', '--lower', '80000', '--upper', '90000', '--grids', '10', '--size', '1', '--live']));
});
