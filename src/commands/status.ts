import type { StatusOptions } from '../args.js';
import { createRestClient, networkName, normaliseAddress } from '../hyperliquid.js';
import { formatPriceDisplay, formatUsd, renderTable, type Column } from '../table.js';

export async function runStatus(options: StatusOptions): Promise<void> {
  const client = createRestClient(options.testnet, false);
  const user = normaliseAddress(options.address ?? process.env.HYPERLIQUID_ACCOUNT_ADDRESS, 'Account address');
  const [summary, openOrders] = await Promise.all([
    client.getPerpAccountSummary({ user }),
    client.getOpenOrders({ user }),
  ]);

  const coin = options.coin;
  const positions = summary.assetPositions
    .map((entry) => entry.position)
    .filter((position) => !coin || position.coin === coin);
  const orders = openOrders
    .filter((order) => !coin || order.coin === coin)
    .sort((a, b) => (a.coin === b.coin ? Number(b.limitPx) - Number(a.limitPx) : a.coin.localeCompare(b.coin)));

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          network: networkName(options.testnet),
          user,
          marginSummary: summary.marginSummary,
          withdrawable: summary.withdrawable,
          positions,
          openOrders: orders,
        },
        null,
        2,
      ),
    );
    return;
  }

  console.log(`Account ${user} (${networkName(options.testnet)})${coin ? `, ${coin} only` : ''}`);
  console.log(
    `Account value ${formatUsd(Number(summary.marginSummary.accountValue))} USD   Margin used ${formatUsd(Number(summary.marginSummary.totalMarginUsed))} USD   Withdrawable ${formatUsd(Number(summary.withdrawable))} USD\n`,
  );

  const positionColumns: Column[] = [
    { header: 'Coin' },
    { header: 'Side' },
    { header: 'Size', align: 'right' },
    { header: 'Entry', align: 'right' },
    { header: 'Value (USD)', align: 'right' },
    { header: 'Unrealised PnL', align: 'right' },
    { header: 'Liquidation', align: 'right' },
  ];
  console.log('Positions');
  if (positions.length === 0) {
    console.log('  none');
  } else {
    console.log(
      renderTable(
        positionColumns,
        positions.map((position) => [
          position.coin,
          Number(position.szi) >= 0 ? 'long' : 'short',
          position.szi.replace(/^-/, ''),
          formatPriceDisplay(position.entryPx),
          formatUsd(Number(position.positionValue)),
          formatUsd(Number(position.unrealizedPnl)),
          position.liquidationPx ? formatPriceDisplay(Number(position.liquidationPx).toFixed(2)) : "-",
        ]),
      ),
    );
  }

  const orderColumns: Column[] = [
    { header: 'Coin' },
    { header: 'Side' },
    { header: 'Price', align: 'right' },
    { header: 'Size', align: 'right' },
    { header: 'Notional (USD)', align: 'right' },
    { header: 'Order id', align: 'right' },
  ];
  console.log(`\nOpen orders (${orders.length})`);
  if (orders.length === 0) {
    console.log('  none');
  } else {
    console.log(
      renderTable(
        orderColumns,
        orders.map((order) => [
          order.coin,
          order.side === 'B' ? 'buy' : 'sell',
          formatPriceDisplay(order.limitPx),
          order.sz,
          formatUsd(Number(order.limitPx) * Number(order.sz)),
          String(order.oid),
        ]),
      ),
    );
  }
}
