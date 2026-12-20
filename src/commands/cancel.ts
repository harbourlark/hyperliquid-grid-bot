import type { CancelOptions } from '../args.js';
import { createRestClient, networkName, normaliseAddress, requirePrivateKey } from '../hyperliquid.js';
import { formatPriceDisplay, formatUsd, renderTable, type Column } from '../table.js';

export async function runCancel(options: CancelOptions): Promise<void> {
  if (options.live) {
    requirePrivateKey();
  }
  const client = createRestClient(options.testnet, options.live);
  const configured = process.env.HYPERLIQUID_ACCOUNT_ADDRESS?.trim();
  const user = configured
    ? normaliseAddress(configured, 'HYPERLIQUID_ACCOUNT_ADDRESS')
    : options.live
      ? (await client.getAccountAddress()).toLowerCase()
      : undefined;
  if (!user) {
    throw new Error('Set HYPERLIQUID_ACCOUNT_ADDRESS to the account whose open orders you want to list.');
  }

  const open = await client.getOpenOrders({ user });
  const targets = open
    .filter((order) => !options.coin || order.coin === options.coin)
    .sort((a, b) => Number(b.limitPx) - Number(a.limitPx));

  console.log(`Open orders for ${user} (${networkName(options.testnet)})${options.coin ? `, ${options.coin} only` : ''}: ${targets.length}`);
  if (targets.length === 0) {
    return;
  }
  const columns: Column[] = [
    { header: 'Coin' },
    { header: 'Side' },
    { header: 'Price', align: 'right' },
    { header: 'Size', align: 'right' },
    { header: 'Notional (USD)', align: 'right' },
    { header: 'Order id', align: 'right' },
  ];
  console.log(
    renderTable(
      columns,
      targets.map((order) => [
        order.coin,
        order.side === 'B' ? 'buy' : 'sell',
        formatPriceDisplay(order.limitPx),
        order.sz,
        formatUsd(Number(order.limitPx) * Number(order.sz)),
        String(order.oid),
      ]),
    ),
  );

  if (!options.live) {
    console.log(`\nDry-run: ${targets.length} order${targets.length === 1 ? '' : 's'} would be cancelled. Add --live to cancel.`);
    return;
  }

  const response = await client.cancelOrders({ cancels: targets.map((order) => ({ a: order.coin, o: order.oid })) });
  if (response.status === 'err') {
    throw new Error(`Cancel request rejected: ${response.response}`);
  }
  let cancelled = 0;
  response.response.data.statuses.forEach((status, index) => {
    const order = targets[index];
    if (status === 'success') {
      cancelled += 1;
      console.log(`  Cancelled ${order?.coin ?? ''} order ${order?.oid ?? ''}`);
    } else {
      console.log(`  Could not cancel ${order?.coin ?? ''} order ${order?.oid ?? ''}: ${status.error}`);
    }
  });
  console.log(`\nCancelled ${cancelled} of ${targets.length} orders.`);
  if (cancelled < targets.length) {
    process.exitCode = 1;
  }
}
