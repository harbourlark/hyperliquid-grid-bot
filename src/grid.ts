/**
 * Grid construction and fill handling for a perpetual grid trading bot.
 *
 * A grid divides a price range into equally spaced levels (arithmetic) or
 * levels with an equal percentage step (geometric). Orders resting below the
 * mid price are buys, orders resting above the mid price are sells. When a buy
 * fills, a sell is placed one level higher; when a sell fills, a buy is placed
 * one level lower. Each completed buy and sell pair realises the grid step.
 */
import {
  type Decimal,
  addDecimal,
  compareDecimal,
  decimalToNumber,
  decimalToString,
  divideDecimal,
  multiplyDecimal,
  parseDecimal,
  subtractDecimal,
} from './decimal.js';
import { formatPrice, formatSize } from './precision.js';

export type Side = 'buy' | 'sell';
export type Spacing = 'arithmetic' | 'geometric';
export type GridMode = 'neutral' | 'long' | 'short';

export const MIN_ORDER_NOTIONAL_USD = 10;
export const MAX_GRIDS = 100;

export interface GridSpec {
  lower: string;
  upper: string;
  grids: number;
  spacing: Spacing;
}

export interface GridLevel {
  index: number;
  price: string;
}

function pow(base: number, exponent: number): number {
  return Math.pow(base, exponent);
}

/** Builds the grid levels from lower to upper, rounded to valid Hyperliquid prices. */
export function buildLevels(spec: GridSpec, szDecimals: number): GridLevel[] {
  const lower = parseDecimal(spec.lower);
  const upper = parseDecimal(spec.upper);
  if (lower.units <= 0n) {
    throw new Error('--lower must be greater than zero');
  }
  if (compareDecimal(upper, lower) <= 0) {
    throw new Error('--upper must be greater than --lower');
  }
  if (!Number.isInteger(spec.grids) || spec.grids < 2 || spec.grids > MAX_GRIDS) {
    throw new Error(`--grids must be a whole number between 2 and ${MAX_GRIDS}`);
  }

  const raw: string[] = [];
  if (spec.spacing === 'arithmetic') {
    const step = divideDecimal(subtractDecimal(upper, lower), parseDecimal(spec.grids), 18);
    for (let i = 0; i <= spec.grids; i += 1) {
      const value = i === spec.grids ? upper : addDecimal(lower, multiplyDecimal(step, parseDecimal(i)));
      raw.push(decimalToString(value));
    }
  } else {
    const lo = decimalToNumber(lower);
    const ratio = pow(decimalToNumber(upper) / lo, 1 / spec.grids);
    for (let i = 0; i <= spec.grids; i += 1) {
      const value = i === spec.grids ? upper : parseDecimal((lo * pow(ratio, i)).toPrecision(15));
      raw.push(decimalToString(value));
    }
  }

  const levels: GridLevel[] = [];
  raw.forEach((value, index) => {
    // Round buys down and sells up later is unnecessary: nearest keeps spacing even.
    const price = index === 0 ? formatPrice(value, szDecimals, 'up') : formatPrice(value, szDecimals, 'nearest');
    levels.push({ index, price });
  });

  for (let i = 1; i < levels.length; i += 1) {
    const previous = levels[i - 1]!;
    const current = levels[i]!;
    if (compareDecimal(parseDecimal(current.price), parseDecimal(previous.price)) <= 0) {
      throw new Error(
        `Grid levels ${previous.index} (${previous.price}) and ${current.index} (${current.price}) collapse to the same Hyperliquid tick. Use fewer grids or a wider range.`,
      );
    }
  }
  return levels;
}

export interface SizingInput {
  size?: string;
  notional?: string;
}

/** Size for an order at a level, either fixed or derived from a USD notional per order. */
export function sizeForLevel(level: GridLevel, sizing: SizingInput, szDecimals: number): string {
  let size: string;
  if (sizing.size !== undefined) {
    size = formatSize(sizing.size, szDecimals, 'down');
  } else if (sizing.notional !== undefined) {
    const raw = divideDecimal(parseDecimal(sizing.notional), parseDecimal(level.price), szDecimals + 6);
    size = formatSize(raw, szDecimals, 'down');
  } else {
    throw new Error('Provide --size or --notional');
  }
  const notional = decimalToNumber(multiplyDecimal(parseDecimal(size), parseDecimal(level.price)));
  if (notional < MIN_ORDER_NOTIONAL_USD) {
    throw new Error(
      `Order at level ${level.index} (${size} at ${level.price}) is worth ${notional.toFixed(2)} USD, below the Hyperliquid minimum of ${MIN_ORDER_NOTIONAL_USD} USD per order. Increase --size or --notional.`,
    );
  }
  return size;
}

export interface GridOrder {
  level: number;
  side: Side;
  price: string;
  size: string;
}

export interface GridPlan {
  levels: GridLevel[];
  orders: GridOrder[];
  mid: string;
}

/** Initial orders: buys below mid (neutral and long grids) and sells above mid (neutral and short grids). */
export function planInitialOrders(
  levels: GridLevel[],
  mid: string,
  mode: GridMode,
  sizing: SizingInput,
  szDecimals: number,
): GridOrder[] {
  const midValue = parseDecimal(mid);
  const orders: GridOrder[] = [];
  for (const level of levels) {
    const relation = compareDecimal(parseDecimal(level.price), midValue);
    if (relation < 0 && mode !== 'short') {
      orders.push({ level: level.index, side: 'buy', price: level.price, size: sizeForLevel(level, sizing, szDecimals) });
    } else if (relation > 0 && mode !== 'long') {
      orders.push({ level: level.index, side: 'sell', price: level.price, size: sizeForLevel(level, sizing, szDecimals) });
    }
  }
  if (orders.length === 0) {
    throw new Error(
      `No grid orders to place: the mid price ${mid} leaves no ${mode === 'long' ? 'levels below' : mode === 'short' ? 'levels above' : 'levels around'} it inside the range. Adjust --lower and --upper.`,
    );
  }
  return orders;
}

/**
 * Counter order placed after a fill: a filled buy is paired with a sell one
 * level higher, a filled sell with a buy one level lower. Returns undefined at
 * the edges of the range, where the position is held until price returns.
 */
export function counterOrder(
  filled: { level: number; side: Side; size: string },
  levels: GridLevel[],
): GridOrder | undefined {
  const targetIndex = filled.side === 'buy' ? filled.level + 1 : filled.level - 1;
  const target = levels[targetIndex];
  if (!target) {
    return undefined;
  }
  return {
    level: target.index,
    side: filled.side === 'buy' ? 'sell' : 'buy',
    price: target.price,
    size: filled.size,
  };
}

export interface StepStats {
  level: number;
  stepPercent: number;
  profitPerGridUsd: number;
}

/** Step size between consecutive levels and the gross profit of one buy and sell pair at the order size. */
export function stepStats(levels: GridLevel[], orders: GridOrder[]): StepStats[] {
  const sizeByLevel = new Map(orders.map((order) => [order.level, order.size]));
  const stats: StepStats[] = [];
  for (let i = 1; i < levels.length; i += 1) {
    const low = parseDecimal(levels[i - 1]!.price);
    const high = parseDecimal(levels[i]!.price);
    const diff = subtractDecimal(high, low);
    const stepPercent = (decimalToNumber(diff) / decimalToNumber(low)) * 100;
    const size = sizeByLevel.get(i - 1) ?? sizeByLevel.get(i);
    const profit = size ? decimalToNumber(multiplyDecimal(diff, parseDecimal(size))) : 0;
    stats.push({ level: i, stepPercent, profitPerGridUsd: profit });
  }
  return stats;
}

export function sumNotional(orders: GridOrder[], side: Side): Decimal {
  return orders
    .filter((order) => order.side === side)
    .reduce(
      (total, order) => addDecimal(total, multiplyDecimal(parseDecimal(order.price), parseDecimal(order.size))),
      parseDecimal(0),
    );
}
