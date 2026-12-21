import { writeFileSync } from 'node:fs';
import type { GridOptions } from '../args.js';
import { decimalToString } from '../decimal.js';
import { buildLevels, planInitialOrders, stepStats, sumNotional, type GridOrder, type GridLevel } from '../grid.js';
import { createRestClient, findMarket, loadPerpMarkets, midPriceOf, networkName } from '../hyperliquid.js';
import { pairProfits, previewLevels, topOfBook, type BookSnapshot, type FeeRates, type LevelPreview, type PairProfit, type TopOfBook } from '../book.js';
import { assertWithinCap, totalNotionalUsd } from '../risk.js';
import { formatPriceDisplay, formatUsd, renderTable, type Column } from '../table.js';

export interface PreparedGrid {
  coin: string;
  szDecimals: number;
  assetIndex: number;
  mid: string;
  levels: GridLevel[];
  orders: GridOrder[];
}

export interface BookPreview {
  top: TopOfBook;
  fees: FeeRates;
  levels: LevelPreview[];
  pairs: PairProfit[];
  bookTime: number;
}

const BASE_FEE_USER = '0x0000000000000000000000000000000000000000';

export async function prepareGrid(options: GridOptions, withSigner: boolean): Promise<PreparedGrid> {
  const client = createRestClient(options.testnet, withSigner);
  const markets = await loadPerpMarkets(client);
  const market = findMarket(markets, options.coin);
  const szDecimals = market.asset.szDecimals;
  const mid = midPriceOf(market);
  const levels = buildLevels(
    { lower: options.lower, upper: options.upper, grids: options.grids, spacing: options.spacing },
    szDecimals,
  );
  const orders = planInitialOrders(
    levels,
    mid,
    options.mode,
    {
      ...(options.size !== undefined ? { size: options.size } : {}),
      ...(options.notional !== undefined ? { notional: options.notional } : {}),
    },
    szDecimals,
  );
  assertWithinCap(orders, options.maxNotionalUsd);
  if (options.stopBelow !== undefined && Number(mid) <= Number(options.stopBelow)) {
    throw new Error(`The mid price ${mid} is already at or below --stop-below ${options.stopBelow}. Choose a lower stop.`);
  }
  if (options.stopAbove !== undefined && Number(mid) >= Number(options.stopAbove)) {
    throw new Error(`The mid price ${mid} is already at or above --stop-above ${options.stopAbove}. Choose a higher stop.`);
  }
  return { coin: market.asset.name, szDecimals, assetIndex: market.index, mid, levels, orders };
}

/** Reads the live L2 order book and the perpetual fee schedule, then builds the preview for the grid orders. */
export async function loadBookPreview(options: GridOptions, grid: PreparedGrid): Promise<BookPreview> {
  const client = createRestClient(options.testnet, false);
  const account = process.env.HYPERLIQUID_ACCOUNT_ADDRESS?.trim();
  const useAccount = account !== undefined && /^0x[0-9a-fA-F]{40}$/.test(account);
  const [bookResponse, book4, book3, book2, feesResponse] = await Promise.all([
    client.getOrderBook({ coin: grid.coin }),
    client.getOrderBook({ coin: grid.coin, nSigFigs: 4 }),
    client.getOrderBook({ coin: grid.coin, nSigFigs: 3 }),
    client.getOrderBook({ coin: grid.coin, nSigFigs: 2 }),
    client.getUserFees({ user: useAccount ? account : BASE_FEE_USER }),
  ]);
  if (!bookResponse) {
    throw new Error(`No order book is available for ${grid.coin}.`);
  }
  const book: BookSnapshot = { bids: bookResponse.levels[0], asks: bookResponse.levels[1] };
  const depthBooks: BookSnapshot[] = [book];
  for (const aggregated of [book4, book3, book2]) {
    if (aggregated) {
      depthBooks.push({ bids: aggregated.levels[0], asks: aggregated.levels[1] });
    }
  }
  const fees: FeeRates = useAccount
    ? { maker: Number(feesResponse.userAddRate), taker: Number(feesResponse.userCrossRate), source: 'account' }
    : { maker: Number(feesResponse.feeSchedule.add), taker: Number(feesResponse.feeSchedule.cross), source: 'base schedule' };
  return {
    top: topOfBook(book),
    fees,
    levels: previewLevels(grid.orders, book, fees, depthBooks),
    pairs: pairProfits(grid.orders, fees),
    bookTime: bookResponse.time,
  };
}

const COLUMNS: Column[] = [
  { header: 'Level', align: 'right' },
  { header: 'Side' },
  { header: 'Price', align: 'right' },
  { header: 'Size', align: 'right' },
  { header: 'Notional (USD)', align: 'right' },
  { header: 'From mid', align: 'right' },
];

const BOOK_COLUMNS: Column[] = [
  { header: 'Level', align: 'right' },
  { header: 'Side' },
  { header: 'Price', align: 'right' },
  { header: 'Size', align: 'right' },
  { header: 'Notional (USD)', align: 'right' },
  { header: 'Post-only' },
  { header: 'Depth ahead', align: 'right' },
  { header: 'Depth ahead (USD)', align: 'right' },
  { header: 'Maker fee', align: 'right' },
  { header: 'Taker fee', align: 'right' },
];

function feePercent(rate: number): string {
  return `${(rate * 100).toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}%`;
}

function range(values: number[], decimals = 4): string {
  if (values.length === 0) {
    return '0';
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  return min === max ? formatUsd(min, decimals) : `${formatUsd(min, decimals)} to ${formatUsd(max, decimals)}`;
}

export function renderPlan(options: GridOptions, grid: PreparedGrid): string {
  const mid = Number(grid.mid);
  const rows = [...grid.levels].reverse().map((level) => {
    const order = grid.orders.find((candidate) => candidate.level === level.index);
    const distance = ((Number(level.price) - mid) / mid) * 100;
    return [
      String(level.index),
      order ? order.side : Number(level.price) === mid ? 'mid' : '-',
      formatPriceDisplay(level.price),
      order ? order.size : '-',
      order ? formatUsd(Number(order.price) * Number(order.size)) : '-',
      `${distance > 0 ? '+' : ''}${distance.toFixed(2)}%`,
    ];
  });

  const stats = stepStats(grid.levels, grid.orders);
  const steps = stats.map((stat) => stat.stepPercent);
  const minStep = Math.min(...steps);
  const maxStep = Math.max(...steps);
  const buys = grid.orders.filter((order) => order.side === 'buy').length;
  const sells = grid.orders.filter((order) => order.side === 'sell').length;
  const profits = stats.map((stat) => stat.profitPerGridUsd).filter((value) => value > 0);

  const lines = [
    `${grid.coin} ${options.mode} grid (${networkName(options.testnet)}), ${options.grids} grids, ${options.spacing} spacing`,
    `Range ${formatPriceDisplay(grid.levels[0]!.price)} to ${formatPriceDisplay(grid.levels[grid.levels.length - 1]!.price)}   Mid ${formatPriceDisplay(grid.mid)}   szDecimals ${grid.szDecimals}, asset index ${grid.assetIndex}`,
    '',
    renderTable(COLUMNS, rows),
    '',
    `Orders: ${buys} buy, ${sells} sell   Buy notional ${formatUsd(Number(decimalToString(sumNotional(grid.orders, 'buy'))))} USD   Sell notional ${formatUsd(Number(decimalToString(sumNotional(grid.orders, 'sell'))))} USD`,
    `Grid step: ${minStep === maxStep ? minStep.toFixed(3) : `${minStep.toFixed(3)} to ${maxStep.toFixed(3)}`}%   Gross profit per completed grid: ${profits.length ? `${formatUsd(Math.min(...profits), 4)} to ${formatUsd(Math.max(...profits), 4)}` : '0'} USD, before fees`,
  ];
  if (options.maxNotionalUsd !== undefined) {
    lines.push(
      `Exposure cap: ${formatUsd(options.maxNotionalUsd)} USD   Resting grid notional at start: ${formatUsd(totalNotionalUsd(grid.orders))} USD`,
    );
  }
  if (options.stopBelow !== undefined || options.stopAbove !== undefined) {
    const parts = [
      options.stopBelow !== undefined ? `below ${formatPriceDisplay(options.stopBelow)}` : undefined,
      options.stopAbove !== undefined ? `above ${formatPriceDisplay(options.stopAbove)}` : undefined,
    ].filter((part): part is string => part !== undefined);
    lines.push(`Safety stops: ${parts.join(', ')}`);
  }
  return lines.join('\n');
}

export function renderBookPreview(grid: PreparedGrid, preview: BookPreview, network: string): string {
  const { top, fees } = preview;
  const rows = [...preview.levels].reverse().map((level) => [
    String(level.level),
    level.side,
    formatPriceDisplay(level.price),
    level.size,
    formatUsd(level.notionalUsd),
    level.placement,
    `${level.depthCovered ? '' : '> '}${level.depthAheadSize.toFixed(grid.szDecimals)}`,
    `${level.depthCovered ? '' : '> '}${formatUsd(level.depthAheadUsd)}`,
    formatUsd(level.makerFeeUsd, 4),
    formatUsd(level.takerFeeUsd, 4),
  ]);
  const resting = preview.levels.filter((level) => level.placement === 'rests').length;
  const crossing = preview.levels.length - resting;
  const lines = [
    `Live ${grid.coin} L2 order book (${network})`,
    `Best bid ${formatPriceDisplay(String(top.bestBid))}   Best ask ${formatPriceDisplay(String(top.bestAsk))}   Spread ${formatPriceDisplay(top.spread.toFixed(6).replace(/0+$/, '').replace(/\.$/, ''))} (${top.spreadBps.toFixed(2)} bps)`,
    `Visible depth: ${formatUsd(top.bidDepthUsd)} USD on the bid side, ${formatUsd(top.askDepthUsd)} USD on the ask side (top 20 levels each)`,
    `Fees (${fees.source}): maker ${feePercent(fees.maker)}, taker ${feePercent(fees.taker)}`,
    '',
    renderTable(BOOK_COLUMNS, rows),
    '',
    `Post-only check: ${resting} order${resting === 1 ? '' : 's'} would rest, ${crossing} would cross the spread.`,
  ];
  if (preview.pairs.length > 0) {
    lines.push(
      `Per completed grid: gross ${range(preview.pairs.map((pair) => pair.grossUsd))} USD, maker fees ${range(preview.pairs.map((pair) => pair.makerFeesUsd))} USD, net after maker fees ${range(preview.pairs.map((pair) => pair.netMakerUsd))} USD, net after taker fees ${range(preview.pairs.map((pair) => pair.netTakerUsd))} USD`,
    );
  }
  lines.push(
    'Depth ahead is the visible size on the same side at prices equal to or better than the grid order, read from the full precision book near the mid and from aggregated books further away.',
  );
  if (preview.levels.some((level) => !level.depthCovered)) {
    lines.push('A ">" prefix marks levels beyond the visible book, where the depth ahead is a lower bound.');
  }
  return lines.join('\n');
}

export function planJson(options: GridOptions, grid: PreparedGrid, preview?: BookPreview): Record<string, unknown> {
  return {
    coin: grid.coin,
    network: networkName(options.testnet),
    mode: options.mode,
    spacing: options.spacing,
    mid: grid.mid,
    levels: grid.levels,
    orders: grid.orders,
    ...(options.maxNotionalUsd !== undefined
      ? { maxNotionalUsd: options.maxNotionalUsd, restingNotionalUsd: Number(totalNotionalUsd(grid.orders).toFixed(4)) }
      : {}),
    ...(preview
      ? {
          orderBook: {
            bestBid: preview.top.bestBid,
            bestAsk: preview.top.bestAsk,
            spread: Number(preview.top.spread.toFixed(8)),
            spreadBps: Number(preview.top.spreadBps.toFixed(4)),
            bidDepthUsd: Number(preview.top.bidDepthUsd.toFixed(2)),
            askDepthUsd: Number(preview.top.askDepthUsd.toFixed(2)),
            time: preview.bookTime,
          },
          fees: preview.fees,
          levelPreview: preview.levels.map((level) => ({
            ...level,
            notionalUsd: Number(level.notionalUsd.toFixed(4)),
            depthAheadSize: Number(level.depthAheadSize.toFixed(grid.szDecimals)),
            depthAheadUsd: Number(level.depthAheadUsd.toFixed(2)),
            makerFeeUsd: Number(level.makerFeeUsd.toFixed(6)),
            takerFeeUsd: Number(level.takerFeeUsd.toFixed(6)),
          })),
          pairProfits: preview.pairs.map((pair) => ({
            fromLevel: pair.fromLevel,
            toLevel: pair.toLevel,
            grossUsd: Number(pair.grossUsd.toFixed(6)),
            makerFeesUsd: Number(pair.makerFeesUsd.toFixed(6)),
            netMakerUsd: Number(pair.netMakerUsd.toFixed(6)),
            netTakerUsd: Number(pair.netTakerUsd.toFixed(6)),
          })),
        }
      : {}),
  };
}

export async function runPlan(options: GridOptions): Promise<void> {
  const grid = await prepareGrid(options, false);
  const preview = options.book ? await loadBookPreview(options, grid) : undefined;
  const json = planJson(options, grid, preview);

  if (options.exportPath !== undefined) {
    writeFileSync(options.exportPath, `${JSON.stringify(json, null, 2)}\n`);
  }

  if (options.json) {
    console.log(JSON.stringify(json, null, 2));
  } else {
    console.log(renderPlan(options, grid));
    if (preview) {
      console.log(`\n${renderBookPreview(grid, preview, networkName(options.testnet))}`);
    }
    console.log('\nPlan only: no orders were submitted. Use "run" for a dry-run simulation or "run --live" to place the grid.');
  }
  if (options.exportPath !== undefined) {
    console.log(`Plan exported to ${options.exportPath}`);
  }
}
