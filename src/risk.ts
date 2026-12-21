/**
 * Safety bounds and exposure caps for a running grid.
 */
import type { GridOrder } from './grid.js';

export interface StopBounds {
  stopBelow?: string;
  stopAbove?: string;
}

export type StopTrigger = { bound: 'below' | 'above'; price: string; threshold: string };

/** Returns which stop bound a traded price has reached, if any. */
export function checkStop(price: string, bounds: StopBounds): StopTrigger | undefined {
  const value = Number(price);
  if (bounds.stopBelow !== undefined && value <= Number(bounds.stopBelow)) {
    return { bound: 'below', price, threshold: bounds.stopBelow };
  }
  if (bounds.stopAbove !== undefined && value >= Number(bounds.stopAbove)) {
    return { bound: 'above', price, threshold: bounds.stopAbove };
  }
  return undefined;
}

export function hasStopBounds(bounds: StopBounds): boolean {
  return bounds.stopBelow !== undefined || bounds.stopAbove !== undefined;
}

export function notionalOf(order: { price: string; size: string }): number {
  return Number(order.price) * Number(order.size);
}

export function totalNotionalUsd(orders: { price: string; size: string }[]): number {
  return orders.reduce((total, order) => total + notionalOf(order), 0);
}

/** Checks that the initial grid orders fit within the exposure cap. */
export function assertWithinCap(orders: GridOrder[], maxNotionalUsd: number | undefined): void {
  if (maxNotionalUsd === undefined) {
    return;
  }
  const total = totalNotionalUsd(orders);
  if (total > maxNotionalUsd) {
    throw new Error(
      `The initial grid orders are worth ${total.toFixed(2)} USD, above --max-notional-usd ${maxNotionalUsd}. Use fewer grids, a smaller size per level, or raise the cap.`,
    );
  }
}

/** True when adding an order keeps the resting grid notional within the cap. */
export function fitsCap(resting: { price: string; size: string }[], next: { price: string; size: string }, maxNotionalUsd: number | undefined): boolean {
  if (maxNotionalUsd === undefined) {
    return true;
  }
  return totalNotionalUsd(resting) + notionalOf(next) <= maxNotionalUsd + 1e-9;
}
