/**
 * Small argument parser built on Node.js built-ins only.
 */
import { parseArgs } from 'node:util';
import type { GridMode, Spacing } from './grid.js';

export type CommandName = 'plan' | 'run' | 'status' | 'cancel';

export interface GridOptions {
  command: 'plan' | 'run';
  coin: string;
  lower: string;
  upper: string;
  grids: number;
  spacing: Spacing;
  mode: GridMode;
  size?: string;
  notional?: string;
  live: boolean;
  testnet: boolean;
  duration?: number;
  cancelOnExit: boolean;
  json: boolean;
  /** Show the live L2 order book preview with depth ahead and fee estimates. */
  book: boolean;
  /** Write the plan as JSON to this path. */
  exportPath?: string;
  stopBelow?: string;
  stopAbove?: string;
  maxNotionalUsd?: number;
}

export interface StatusOptions {
  command: 'status';
  coin?: string;
  address?: string;
  testnet: boolean;
  json: boolean;
}

export interface CancelOptions {
  command: 'cancel';
  coin?: string;
  live: boolean;
  testnet: boolean;
}

export interface HelpResult {
  command: 'help';
  topic?: string;
}

export type ParsedArgs = GridOptions | StatusOptions | CancelOptions | HelpResult;

export const USAGE = `hyperliquid-grid-bot: grid trading bot for Hyperliquid perpetuals

Usage:
  hl-grid plan   <COIN> --lower <PRICE> --upper <PRICE> --grids <N> (--size <SIZE> | --notional <USD>) [options]
  hl-grid run    <COIN> --lower <PRICE> --upper <PRICE> --grids <N> (--size <SIZE> | --notional <USD>) [options]
  hl-grid status [--coin <COIN>] [--address 0x...] [--testnet] [--json]
  hl-grid cancel [--coin <COIN>] [--live] [--testnet]

Grid options:
  --lower <PRICE>       Bottom of the grid range
  --upper <PRICE>       Top of the grid range
  --grids <N>           Number of grid intervals, 2 to 100
  --spacing <TYPE>      arithmetic (equal price steps, default) or geometric (equal percentage steps)
  --mode <MODE>         neutral (default), long (buys only) or short (sells only)
  --size <SIZE>         Order size per grid level, in coins
  --notional <USD>      USD value per grid order (minimum 10 USD per order)
  --json                Print the plan as JSON (plan only)
  --book                Add a live L2 order book preview: spread, depth ahead of each level, post-only check and fee estimates
  --export <PATH>       Write the plan as JSON to a file (plan only)
  --max-notional-usd <USD>  Cap the total USD notional of resting grid orders
  --stop-below <PRICE>  Stop the grid when a trade prints at or below this price (run only)
  --stop-above <PRICE>  Stop the grid when a trade prints at or above this price (run only)
  --dry-run             Simulate fills from live trades without placing orders (default for run)

Run options:
  --live                Place real orders. Without it, run is a dry-run that simulates fills from live trades
  --duration <SECONDS>  Stop after this many seconds (dry-run and live)
  --keep-orders         Leave grid orders resting on exit instead of cancelling them (live only)

Common options:
  --testnet             Use Hyperliquid testnet
  -h, --help            Show help
`;

function positiveNumber(value: string | undefined, label: string): string {
  if (value === undefined) {
    throw new Error(`${label} is required`);
  }
  if (!/^\d+(\.\d+)?$/.test(value) || Number(value) <= 0) {
    throw new Error(`${label} must be a positive number, received "${value}"`);
  }
  return value;
}

function integer(value: string | undefined, label: string, fallback?: number): number {
  if (value === undefined) {
    if (fallback !== undefined) {
      return fallback;
    }
    throw new Error(`${label} is required`);
  }
  if (!/^\d+$/.test(value)) {
    throw new Error(`${label} must be a whole number, received "${value}"`);
  }
  return Number(value);
}

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[], label: string, fallback: T): T {
  if (value === undefined) {
    return fallback;
  }
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(`${label} must be one of ${allowed.join(', ')}, received "${value}"`);
  }
  return value as T;
}

export function parseCliArgs(argv: string[]): ParsedArgs {
  const [first, ...rest] = argv;
  if (first === undefined || first === '--help' || first === '-h' || first === 'help') {
    return { command: 'help', ...(rest[0] ? { topic: rest[0] } : {}) };
  }
  if (!['plan', 'run', 'status', 'cancel'].includes(first)) {
    throw new Error(`Unknown command "${first}". Run hl-grid --help for usage.`);
  }

  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    strict: true,
    options: {
      lower: { type: 'string' },
      upper: { type: 'string' },
      grids: { type: 'string' },
      spacing: { type: 'string' },
      mode: { type: 'string' },
      size: { type: 'string' },
      notional: { type: 'string' },
      live: { type: 'boolean' },
      testnet: { type: 'boolean' },
      duration: { type: 'string' },
      'keep-orders': { type: 'boolean' },
      coin: { type: 'string' },
      address: { type: 'string' },
      json: { type: 'boolean' },
      book: { type: 'boolean' },
      export: { type: 'string' },
      'max-notional-usd': { type: 'string' },
      'stop-below': { type: 'string' },
      'stop-above': { type: 'string' },
      'dry-run': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });

  if (values.help) {
    return { command: 'help', topic: first };
  }

  const testnet = values.testnet === true;

  if (first === 'plan' || first === 'run') {
    const coin = positionals[0];
    if (!coin) {
      throw new Error(`${first} needs a coin, for example: hl-grid ${first} BTC --lower 85000 --upper 95000 --grids 10 --notional 20`);
    }
    if (positionals.length > 1) {
      throw new Error(`Unexpected argument "${positionals[1]}"`);
    }
    if (values.size !== undefined && values.notional !== undefined) {
      throw new Error('Use either --size or --notional, not both');
    }
    if (values.size === undefined && values.notional === undefined) {
      throw new Error('Provide --size or --notional');
    }
    if (first === 'plan' && values.live) {
      throw new Error('plan never places orders. Use run --live to place grid orders.');
    }
    if (first === 'plan' && values['dry-run']) {
      throw new Error('--dry-run applies to run. Use plan to preview a grid.');
    }
    if (first === 'run' && values['dry-run'] && values.live) {
      throw new Error('Use either --dry-run or --live, not both');
    }
    if (first === 'run' && values.export !== undefined) {
      throw new Error('--export applies to plan. Use "hl-grid plan ... --export <PATH>".');
    }
    if (first === 'plan' && (values['stop-below'] !== undefined || values['stop-above'] !== undefined)) {
      throw new Error('--stop-below and --stop-above apply to run, which watches the live trade stream.');
    }
    if (values.export !== undefined && values.export.trim() === '') {
      throw new Error('--export needs a file path');
    }
    const stopBelow = values['stop-below'] === undefined ? undefined : positiveNumber(values['stop-below'], '--stop-below');
    const stopAbove = values['stop-above'] === undefined ? undefined : positiveNumber(values['stop-above'], '--stop-above');
    if (stopBelow !== undefined && stopAbove !== undefined && Number(stopBelow) >= Number(stopAbove)) {
      throw new Error('--stop-below must be lower than --stop-above');
    }
    const maxNotionalUsd = values['max-notional-usd'] === undefined ? undefined : Number(positiveNumber(values['max-notional-usd'], '--max-notional-usd'));
    const duration = values.duration === undefined ? undefined : integer(values.duration, '--duration');
    if (duration !== undefined && duration <= 0) {
      throw new Error('--duration must be greater than zero');
    }
    return {
      command: first,
      coin,
      lower: positiveNumber(values.lower, '--lower'),
      upper: positiveNumber(values.upper, '--upper'),
      grids: integer(values.grids, '--grids'),
      spacing: oneOf(values.spacing, ['arithmetic', 'geometric'] as const, '--spacing', 'arithmetic'),
      mode: oneOf(values.mode, ['neutral', 'long', 'short'] as const, '--mode', 'neutral'),
      ...(values.size !== undefined ? { size: positiveNumber(values.size, '--size') } : {}),
      ...(values.notional !== undefined ? { notional: positiveNumber(values.notional, '--notional') } : {}),
      live: values.live === true,
      testnet,
      ...(duration !== undefined ? { duration } : {}),
      cancelOnExit: values['keep-orders'] !== true,
      json: values.json === true,
      book: values.book === true,
      ...(values.export !== undefined ? { exportPath: values.export } : {}),
      ...(stopBelow !== undefined ? { stopBelow } : {}),
      ...(stopAbove !== undefined ? { stopAbove } : {}),
      ...(maxNotionalUsd !== undefined ? { maxNotionalUsd } : {}),
    };
  }

  if (positionals.length > 0) {
    throw new Error(`Unexpected argument "${positionals[0]}"`);
  }

  if (first === 'status') {
    return {
      command: 'status',
      ...(values.coin ? { coin: values.coin } : {}),
      ...(values.address ? { address: values.address } : {}),
      testnet,
      json: values.json === true,
    };
  }

  return {
    command: 'cancel',
    ...(values.coin ? { coin: values.coin } : {}),
    live: values.live === true,
    testnet,
  };
}
