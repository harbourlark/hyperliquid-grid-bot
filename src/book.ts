/**
 * Live L2 order book preview and fee estimates for a grid plan.
 *
 * The preview reads the live top of book, checks which grid orders would rest
 * as post-only orders and which would cross the spread, measures the visible
 * book depth between each grid order and the touch, and estimates maker and
 * taker fees for every level and for one completed buy and sell pair.
 */
import type { GridOrder, Side } from './grid.js';

export interface BookLevel {
  px: string;
  sz: string;
  n: number;
}

export interface BookSnapshot {
  bids: BookLevel[];
  asks: BookLevel[];
}

/** An aggregated order book (l2Book with nSigFigs), used to measure depth further from the mid. */
export interface DepthBook extends BookSnapshot {
  /** Aggregation level: undefined for the full precision book, or 4, 3 or 2 significant figures. */
  nSigFigs?: 4 | 3 | 2;
}

export interface FeeRates {
  /** Maker (add) fee rate as a fraction, for example 0.00015 for 0.015%. */
  maker: number;
  /** Taker (cross) fee rate as a fraction, for example 0.00045 for 0.045%. */
  taker: number;
  /** Where the rates came from. */
  source: 'base schedule' | 'account';
}

export interface TopOfBook {
  bestBid: number;
  bestAsk: number;
  spread: number;
  spreadBps: number;
  mid: number;
  bidDepthUsd: number;
  askDepthUsd: number;
}

export function depthUsd(levels: BookLevel[]): number {
  return levels.reduce((total, level) => total + Number(level.px) * Number(level.sz), 0);
}

export function topOfBook(book: BookSnapshot): TopOfBook {
  const bid = book.bids[0];
  const ask = book.asks[0];
  if (!bid || !ask) {
    throw new Error('The order book has no bids or no asks right now. Try again in a moment.');
  }
  const bestBid = Number(bid.px);
  const bestAsk = Number(ask.px);
  const mid = (bestBid + bestAsk) / 2;
  const spread = bestAsk - bestBid;
  return {
    bestBid,
    bestAsk,
    spread,
    spreadBps: (spread / mid) * 10_000,
    mid,
    bidDepthUsd: depthUsd(book.bids),
    askDepthUsd: depthUsd(book.asks),
  };
}

export type Placement = 'rests' | 'crosses';

export interface LevelPreview {
  level: number;
  side: Side;
  price: string;
  size: string;
  notionalUsd: number;
  /** Whether a post-only order at this price rests on the book or would cross the spread. */
  placement: Placement;
  /** Visible size on the same side at prices equal to or better than this order, in coins. */
  depthAheadSize: number;
  /** The same depth ahead, in USD. */
  depthAheadUsd: number;
  /** False when even the widest aggregated book does not reach this price. */
  depthCovered: boolean;
  makerFeeUsd: number;
  takerFeeUsd: number;
}

/** A post-only buy crosses when its price is at or above the best ask; a post-only sell crosses at or below the best bid. */
export function placementOf(side: Side, price: number, top: TopOfBook): Placement {
  if (side === 'buy') {
    return price >= top.bestAsk ? 'crosses' : 'rests';
  }
  return price <= top.bestBid ? 'crosses' : 'rests';
}

/**
 * True when the visible levels of a book reach the given price on that side.
 * A full book is never reported as cut off when the exchange returned fewer than 20 levels.
 */
export function coversPrice(side: Side, price: number, book: BookSnapshot): boolean {
  const levels = side === 'buy' ? book.bids : book.asks;
  const last = levels[levels.length - 1];
  if (!last) {
    return false;
  }
  if (levels.length < 20) {
    return true;
  }
  return side === 'buy' ? price >= Number(last.px) : price <= Number(last.px);
}

/**
 * Picks the finest book whose visible levels reach the price, so depth ahead
 * stays accurate close to the mid and still covers grid levels further away.
 */
export function bookForPrice(side: Side, price: number, books: BookSnapshot[]): { book: BookSnapshot; covered: boolean } {
  for (const book of books) {
    if (coversPrice(side, price, book)) {
      return { book, covered: true };
    }
  }
  return { book: books[books.length - 1] ?? { bids: [], asks: [] }, covered: false };
}

export function depthAhead(side: Side, price: number, book: BookSnapshot): { size: number; usd: number } {
  const levels = side === 'buy' ? book.bids : book.asks;
  let size = 0;
  let usd = 0;
  for (const level of levels) {
    const px = Number(level.px);
    const betterOrEqual = side === 'buy' ? px >= price : px <= price;
    if (betterOrEqual) {
      size += Number(level.sz);
      usd += px * Number(level.sz);
    }
  }
  return { size, usd };
}

export function previewLevels(
  orders: GridOrder[],
  book: BookSnapshot,
  fees: FeeRates,
  depthBooks: BookSnapshot[] = [book],
): LevelPreview[] {
  const top = topOfBook(book);
  return orders.map((order) => {
    const price = Number(order.price);
    const notionalUsd = price * Number(order.size);
    const chosen = bookForPrice(order.side, price, depthBooks);
    const ahead = depthAhead(order.side, price, chosen.book);
    return {
      level: order.level,
      side: order.side,
      price: order.price,
      size: order.size,
      notionalUsd,
      placement: placementOf(order.side, price, top),
      depthAheadSize: ahead.size,
      depthAheadUsd: ahead.usd,
      depthCovered: chosen.covered,
      makerFeeUsd: notionalUsd * fees.maker,
      takerFeeUsd: notionalUsd * fees.taker,
    };
  });
}

export interface PairProfit {
  fromLevel: number;
  toLevel: number;
  grossUsd: number;
  makerFeesUsd: number;
  netMakerUsd: number;
  netTakerUsd: number;
}

/**
 * Profit of every buy at one level and sell one level higher, at the order
 * size, before fees, after two maker fees and after two taker fees.
 */
export function pairProfits(orders: GridOrder[], fees: FeeRates): PairProfit[] {
  const byLevel = new Map(orders.map((order) => [order.level, order]));
  const pairs: PairProfit[] = [];
  const levels = [...new Set(orders.map((order) => order.level))].sort((a, b) => a - b);
  for (const level of levels) {
    const low = byLevel.get(level);
    const high = byLevel.get(level + 1);
    if (!low || !high) {
      continue;
    }
    // Matches the plan summary: the size of the lower level when it holds an order.
    const size = Number(low.size);
    const buyNotional = Number(low.price) * size;
    const sellNotional = Number(high.price) * size;
    const grossUsd = sellNotional - buyNotional;
    const makerFeesUsd = (buyNotional + sellNotional) * fees.maker;
    const takerFeesUsd = (buyNotional + sellNotional) * fees.taker;
    pairs.push({
      fromLevel: level,
      toLevel: level + 1,
      grossUsd,
      makerFeesUsd,
      netMakerUsd: grossUsd - makerFeesUsd,
      netTakerUsd: grossUsd - takerFeesUsd,
    });
  }
  return pairs;
}
