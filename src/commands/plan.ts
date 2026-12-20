import type { GridOptions } from '../args.js';
import { decimalToString } from '../decimal.js';
import { buildLevels, planInitialOrders, stepStats, sumNotional, type GridOrder, type GridLevel } from '../grid.js';
import { createRestClient, findMarket, loadPerpMarkets, midPriceOf, networkName } from '../hyperliquid.js';
import { formatPriceDisplay, formatUsd, renderTable, type Column } from '../table.js';

export interface PreparedGrid {
  coin: string;
  szDecimals: number;
  assetIndex: number;
  mid: string;
  levels: GridLevel[];
  orders: GridOrder[];
}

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
  return { coin: market.asset.name, szDecimals, assetIndex: market.index, mid, levels, orders };
}

const COLUMNS: Column[] = [
  { header: 'Level', align: 'right' },
  { header: 'Side' },
  { header: 'Price', align: 'right' },
  { header: 'Size', align: 'right' },
  { header: 'Notional (USD)', align: 'right' },
  { header: 'From mid', align: 'right' },
];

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
  return lines.join('\n');
}

export async function runPlan(options: GridOptions): Promise<void> {
  const grid = await prepareGrid(options, false);
  if (options.json) {
    console.log(
      JSON.stringify(
        {
          coin: grid.coin,
          network: networkName(options.testnet),
          mode: options.mode,
          spacing: options.spacing,
          mid: grid.mid,
          levels: grid.levels,
          orders: grid.orders,
        },
        null,
        2,
      ),
    );
    return;
  }
  console.log(renderPlan(options, grid));
  console.log('\nPlan only: no orders were submitted. Use "run" for a dry-run simulation or "run --live" to place the grid.');
}
