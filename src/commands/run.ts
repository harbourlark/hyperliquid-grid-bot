import type { RestClient, UserFill } from '@siebly/hyperliquid-api';
import type { GridOptions } from '../args.js';
import { counterOrder, type GridOrder } from '../grid.js';
import { checkStop, fitsCap, hasStopBounds, totalNotionalUsd, type StopTrigger } from '../risk.js';
import {
  createRestClient,
  createWebsocketClient,
  networkName,
  normaliseAddress,
  requirePrivateKey,
} from '../hyperliquid.js';
import { describeOutcome, readOrderOutcomes, toOrderWire } from '../orders.js';
import { formatPriceDisplay, formatTime, formatUsd } from '../table.js';
import { loadBookPreview, prepareGrid, renderBookPreview, renderPlan, type PreparedGrid } from './plan.js';

interface RestingOrder extends GridOrder {
  oid?: number;
}

interface Stats {
  fills: number;
  completedGrids: number;
  grossProfitUsd: number;
  placed: number;
  rejected: number;
}

function key(order: { level: number; side: string }): string {
  return `${order.level}:${order.side}`;
}

class GridEngine {
  readonly resting = new Map<string, RestingOrder>();
  readonly byOid = new Map<number, RestingOrder>();
  readonly stats: Stats = { fills: 0, completedGrids: 0, grossProfitUsd: 0, placed: 0, rejected: 0 };
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly grid: PreparedGrid,
    private readonly live: boolean,
    private readonly client: RestClient,
    private readonly maxNotionalUsd?: number,
  ) {}

  /** Serialises fill handling so counter orders are processed one at a time. */
  enqueue(task: () => Promise<void>): void {
    this.queue = this.queue.then(task).catch((error: unknown) => {
      console.error('Grid update failed:', error instanceof Error ? error.message : error);
    });
  }

  idle(): Promise<void> {
    return this.queue;
  }

  track(order: RestingOrder): void {
    this.resting.set(key(order), order);
    if (order.oid !== undefined) {
      this.byOid.set(order.oid, order);
    }
  }

  untrack(order: RestingOrder): void {
    this.resting.delete(key(order));
    if (order.oid !== undefined) {
      this.byOid.delete(order.oid);
    }
  }

  async placeInitial(): Promise<void> {
    if (!this.live) {
      for (const order of this.grid.orders) {
        this.track({ ...order });
      }
      console.log(`Dry-run: ${this.grid.orders.length} grid orders are simulated as resting. No orders were submitted.\n`);
      return;
    }
    const wires = this.grid.orders.map((order) => toOrderWire(this.grid.coin, order));
    const response = await this.client.submitOrder({ orders: wires, grouping: 'na' });
    const outcomes = readOrderOutcomes(response, wires.length);
    let resting = 0;
    outcomes.forEach((outcome, index) => {
      const order = this.grid.orders[index]!;
      console.log(`  ${order.side} ${order.size} ${this.grid.coin} at ${formatPriceDisplay(order.price)}: ${describeOutcome(outcome)}`);
      if (outcome.status === 'resting' && outcome.oid !== undefined) {
        this.track({ ...order, oid: outcome.oid });
        resting += 1;
      } else {
        this.stats.rejected += 1;
      }
    });
    this.stats.placed += resting;
    console.log(`\nPlaced ${resting} of ${wires.length} grid orders.\n`);
  }

  async placeCounter(order: GridOrder): Promise<void> {
    if (this.resting.has(key(order))) {
      console.log(`  Counter ${order.side} at level ${order.level} is already resting, skipping.`);
      return;
    }
    if (!fitsCap([...this.resting.values()], order, this.maxNotionalUsd)) {
      console.log(
        `  Counter ${order.side} at level ${order.level} skipped: resting grid notional ${formatUsd(totalNotionalUsd([...this.resting.values()]))} USD is at the --max-notional-usd ${this.maxNotionalUsd} cap.`,
      );
      return;
    }
    if (!this.live) {
      this.track({ ...order });
      console.log(`  [dry-run] counter ${order.side} ${order.size} ${this.grid.coin} at ${formatPriceDisplay(order.price)} (level ${order.level})`);
      return;
    }
    const response = await this.client.submitOrder({ orders: [toOrderWire(this.grid.coin, order)], grouping: 'na' });
    const [outcome] = readOrderOutcomes(response, 1);
    const label = `counter ${order.side} ${order.size} ${this.grid.coin} at ${formatPriceDisplay(order.price)} (level ${order.level})`;
    if (outcome && outcome.status === 'resting' && outcome.oid !== undefined) {
      this.track({ ...order, oid: outcome.oid });
      this.stats.placed += 1;
      console.log(`  ${label}: ${describeOutcome(outcome)}`);
    } else if (outcome && outcome.status === 'filled') {
      // A counter order that fills immediately is handled through the userFills stream.
      console.log(`  ${label}: ${describeOutcome(outcome)}`);
    } else {
      this.stats.rejected += 1;
      console.log(`  ${label}: ${outcome ? describeOutcome(outcome) : 'no status returned'}`);
    }
  }

  async onFilled(order: RestingOrder, fillPrice: string, fillSize: string): Promise<void> {
    this.untrack(order);
    this.stats.fills += 1;
    console.log(
      `[${formatTime()}] ${order.side} filled: ${fillSize} ${this.grid.coin} at ${formatPriceDisplay(fillPrice)} (level ${order.level})`,
    );
    if (order.side === 'sell') {
      const below = this.grid.levels[order.level - 1];
      if (below) {
        this.stats.completedGrids += 1;
        this.stats.grossProfitUsd += (Number(order.price) - Number(below.price)) * Number(fillSize);
      }
    }
    const counter = counterOrder(order, this.grid.levels);
    if (!counter) {
      console.log(`  Level ${order.level} is at the edge of the range, holding until price returns.`);
      return;
    }
    await this.placeCounter(counter);
  }

  /** Dry-run: a simulated buy fills when a trade prints at or below its price, a sell at or above. */
  async onTrade(price: string): Promise<void> {
    const traded = Number(price);
    const touched = [...this.resting.values()].filter((order) =>
      order.side === 'buy' ? traded <= Number(order.price) : traded >= Number(order.price),
    );
    for (const order of touched) {
      if (this.resting.get(key(order)) === order) {
        await this.onFilled(order, order.price, order.size);
      }
    }
  }

  async onUserFill(fill: UserFill): Promise<void> {
    const order = this.byOid.get(fill.oid);
    if (!order) {
      return;
    }
    await this.onFilled(order, fill.px, fill.sz);
  }

  summary(): string {
    const mode = this.live ? 'live' : 'dry-run';
    return [
      '',
      `Summary (${mode}): ${this.stats.fills} fill${this.stats.fills === 1 ? '' : 's'}, ${this.stats.completedGrids} completed grid${this.stats.completedGrids === 1 ? '' : 's'}, gross grid profit about ${formatUsd(this.stats.grossProfitUsd, 4)} USD before fees.`,
      `Resting grid orders: ${this.resting.size}${this.live ? `, placed ${this.stats.placed}, rejected ${this.stats.rejected}` : ''}.`,
    ].join('\n');
  }
}

async function resolveAccountAddress(client: RestClient): Promise<string> {
  const configured = process.env.HYPERLIQUID_ACCOUNT_ADDRESS?.trim();
  if (configured) {
    return normaliseAddress(configured, 'HYPERLIQUID_ACCOUNT_ADDRESS');
  }
  return (await client.getAccountAddress()).toLowerCase();
}

export async function runGrid(options: GridOptions): Promise<void> {
  if (options.live) {
    requirePrivateKey();
  }
  const grid = await prepareGrid(options, options.live);
  console.log(renderPlan(options, grid));

  const client = createRestClient(options.testnet, options.live);
  console.log(`\nMode: ${options.live ? 'LIVE' : 'dry-run'}\n`);
  if (options.book) {
    const preview = await loadBookPreview(options, grid);
    console.log(`\n${renderBookPreview(grid, preview, networkName(options.testnet))}`);
  }
  const engine = new GridEngine(grid, options.live, client, options.maxNotionalUsd);
  const ws = createWebsocketClient(options.testnet);

  let account: string | undefined;
  if (options.live) {
    account = await resolveAccountAddress(client);
    const open = await client.getOpenOrders({ user: account });
    const existing = open.filter((order) => order.coin === grid.coin);
    if (existing.length > 0) {
      ws.close();
      throw new Error(
        `${existing.length} open ${grid.coin} order${existing.length === 1 ? '' : 's'} already exist on this account. Cancel them first with "hl-grid cancel --coin ${grid.coin} --live" so the grid starts from a clean book.`,
      );
    }
  }

  let stopping = false;
  let stopTrigger: StopTrigger | undefined;
  let resolveDone: () => void = () => {};
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });
  const stop = (): void => {
    if (!stopping) {
      stopping = true;
      console.log('\nStopping the grid...');
      resolveDone();
    }
  };
  if (options.duration !== undefined) {
    setTimeout(stop, options.duration * 1000);
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  const seenFills = new Set<string>();
  ws.on('message', (event) => {
    if (event.channel === 'trades') {
      for (const trade of event.data) {
        if (trade.coin !== grid.coin || stopping) {
          continue;
        }
        const trigger = checkStop(trade.px, {
          ...(options.stopBelow !== undefined ? { stopBelow: options.stopBelow } : {}),
          ...(options.stopAbove !== undefined ? { stopAbove: options.stopAbove } : {}),
        });
        if (trigger) {
          stopTrigger = trigger;
          console.log(
            `\n[${formatTime()}] Safety stop: ${grid.coin} traded at ${formatPriceDisplay(trade.px)}, ${trigger.bound === 'below' ? 'at or below --stop-below' : 'at or above --stop-above'} ${formatPriceDisplay(trigger.threshold)}.`,
          );
          stop();
          break;
        }
        if (!options.live) {
          engine.enqueue(() => engine.onTrade(trade.px));
        }
      }
      return;
    }
    if (options.live && event.channel === 'userFills') {
      const data = event.data;
      if (data.isSnapshot) {
        return;
      }
      for (const fill of data.fills) {
        const id = `${fill.tid}:${fill.oid}`;
        if (fill.coin !== grid.coin || seenFills.has(id)) {
          continue;
        }
        seenFills.add(id);
        engine.enqueue(() => engine.onUserFill(fill));
      }
    }
  });
  ws.on('exception', (event) => {
    console.error('WebSocket notice:', JSON.stringify(event.event ?? event));
  });

  try {
    const bounds = {
      ...(options.stopBelow !== undefined ? { stopBelow: options.stopBelow } : {}),
      ...(options.stopAbove !== undefined ? { stopAbove: options.stopAbove } : {}),
    };
    if (hasStopBounds(bounds)) {
      await ws.subscribe({ type: 'trades', coin: grid.coin });
      const parts = [
        options.stopBelow !== undefined ? `at or below ${formatPriceDisplay(options.stopBelow)}` : undefined,
        options.stopAbove !== undefined ? `at or above ${formatPriceDisplay(options.stopAbove)}` : undefined,
      ].filter((part): part is string => part !== undefined);
      console.log(`Safety stops active: the grid stops when an ${grid.coin} trade prints ${parts.join(' or ')}.`);
    }
    if (options.live && account) {
      await ws.subscribe({ type: 'userFills', user: account });
      console.log(`Watching fills for ${account} on ${networkName(options.testnet)}.\n`);
    } else {
      await ws.subscribe({ type: 'trades', coin: grid.coin });
      console.log(`Simulating fills from the live ${grid.coin} trade stream on ${networkName(options.testnet)}.\n`);
    }
    await engine.placeInitial();
    await done;
  } finally {
    ws.close();
    await engine.idle();
  }

  if (options.live && options.cancelOnExit) {
    const targets = [...engine.resting.values()].filter((order) => order.oid !== undefined);
    if (targets.length > 0) {
      const response = await client.cancelOrders({
        cancels: targets.map((order) => ({ a: grid.coin, o: order.oid! })),
      });
      if (response.status === 'err') {
        console.error(`Cancel request rejected: ${response.response}`);
      } else {
        const cancelled = response.response.data.statuses.filter((status) => status === 'success').length;
        console.log(`Cancelled ${cancelled} of ${targets.length} resting grid orders on exit.`);
      }
    }
  } else if (options.live) {
    console.log(`Left ${engine.resting.size} grid orders resting (--keep-orders).`);
  }

  console.log(engine.summary());
  if (stopTrigger) {
    console.log(`Stopped by the safety stop ${stopTrigger.bound === 'below' ? 'below' : 'above'} ${formatPriceDisplay(stopTrigger.threshold)}.`);
  }
  if (!options.live) {
    console.log('Dry-run: no orders were submitted. Add --live to place this grid.');
  }
}
