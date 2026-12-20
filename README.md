# hyperliquid-grid-bot

![hyperliquid-grid-bot demo: live ETH grid plan and dry-run simulation](https://raw.githubusercontent.com/harbourlark/hyperliquid-grid-bot/main/assets/demo.gif)

A TypeScript grid trading bot for Hyperliquid perpetuals, powered by [`@siebly/hyperliquid-api`](https://www.npmjs.com/package/@siebly/hyperliquid-api), the leading community maintained open-source SDK for Hyperliquid.

It builds arithmetic or geometric grids across a price range, places post-only buy orders below the mid price and sell orders above it, and pairs each fill with a counter order one grid level away. A dry-run mode simulates the same fill and counter order logic against the live trade stream, so you can watch a grid work before any order is sent.

## Features

- **Grid planning**: `plan` prints every level with its side, price, size, USD notional and distance from the live mid, plus the grid step and the gross profit of one completed buy and sell pair.
- **Arithmetic and geometric spacing**: equal price steps, or equal percentage steps for wide ranges.
- **Neutral, long and short grids**: neutral places buys and sells, long places buys only, short places sells only.
- **Sizing per level**: a fixed coin size with `--size`, or a USD value per order with `--notional`. Orders below the 10 USD minimum are flagged before anything is sent.
- **Dry-run simulation**: `run` without `--live` subscribes to the live `trades` WebSocket feed and simulates fills and counter orders.
- **Live grid**: `run --live` places the grid as one post-only (`Alo`) batch, follows your fills on the `userFills` WebSocket feed and places counter orders as fills arrive.
- **Clean exit**: on Ctrl+C or `--duration`, a live grid cancels its resting orders, or leaves them with `--keep-orders`.
- **Account view**: `status` shows margin, positions and open orders for any address. `cancel` lists open orders and cancels them with `--live`.
- **Mainnet and testnet**: add `--testnet` to any command.

## Requirements

- Node.js 20 or newer

## Installation

```bash
git clone https://github.com/harbourlark/hyperliquid-grid-bot.git
cd hyperliquid-grid-bot
npm install
npm run build
npm link   # optional, makes the "hl-grid" command available globally
```

Run commands with `node dist/cli.js` or, after `npm link`, with `hl-grid`.

## Configuration

Copy `.env.example` to `.env` and fill in the values you need. `plan`, `status` and dry-run `run` need no private key.

| Variable | Used by | Description |
| --- | --- | --- |
| `HYPERLIQUID_PRIVATE_KEY` | `run --live`, `cancel --live` | Private key of a dedicated Hyperliquid API Wallet (Agent Wallet). |
| `HYPERLIQUID_ACCOUNT_ADDRESS` | `run --live`, `status`, `cancel` | Public address of the main account the API wallet trades for. |

## Commands

```text
hl-grid plan   <COIN> --lower <PRICE> --upper <PRICE> --grids <N> (--size <SIZE> | --notional <USD>) [--spacing arithmetic|geometric] [--mode neutral|long|short] [--json] [--testnet]
hl-grid run    <COIN> --lower <PRICE> --upper <PRICE> --grids <N> (--size <SIZE> | --notional <USD>) [--spacing arithmetic|geometric] [--mode neutral|long|short] [--duration <SECONDS>] [--live] [--keep-orders] [--testnet]
hl-grid status [--coin <COIN>] [--address 0x...] [--json] [--testnet]
hl-grid cancel [--coin <COIN>] [--live] [--testnet]
```

### plan

```bash
node dist/cli.js plan BTC --lower 44000 --upper 49000 --grids 10 --notional 25
node dist/cli.js plan ETH --lower 1400 --upper 1700 --grids 8 --spacing geometric --mode long --size 0.02 --testnet
```

Example output:

```text
BTC neutral grid (mainnet), 10 grids, arithmetic spacing
Range 44,000 to 49,000   Mid 46,549.5   szDecimals 5, asset index 0

Level  Side   Price     Size  Notional (USD)  From mid
-----  ----  ------  -------  --------------  --------
   10  sell  49,000  0.00051           24.99    +5.26%
    9  sell  48,500  0.00051           24.74    +4.19%
    8  sell  48,000  0.00052           24.96    +3.12%
    7  sell  47,500  0.00052           24.70    +2.04%
    6  sell  47,000  0.00053           24.91    +0.97%
    5  buy   46,500  0.00053           24.65    -0.11%
    4  buy   46,000  0.00054           24.84    -1.18%
    3  buy   45,500  0.00054           24.57    -2.25%
    2  buy   45,000  0.00055           24.75    -3.33%
    1  buy   44,500  0.00056           24.92    -4.40%
    0  buy   44,000  0.00056           24.64    -5.48%

Orders: 6 buy, 5 sell   Buy notional 148.37 USD   Sell notional 124.30 USD
Grid step: 1.031 to 1.136%   Gross profit per completed grid: 0.2550 to 0.2800 USD, before fees
```

Prices follow the Hyperliquid perpetual rules: up to 5 significant figures, at most `6 - szDecimals` decimal places, and integer prices always allowed. Sizes use `szDecimals` and are rounded down.

### run (dry-run)

```bash
node dist/cli.js run BTC --lower 46500 --upper 46620 --grids 24 --notional 12 --duration 180
```

Example output from the dry-run simulation on the live BTC trade stream:

```text
Mode: dry-run

Simulating fills from the live BTC trade stream on mainnet.

Dry-run: 25 grid orders are simulated as resting. No orders were submitted.

[07:55:52.993] buy filled: 0.00025 BTC at 46,545 (level 9)
  Counter sell at level 10 is already resting, skipping.
[07:55:55.482] buy filled: 0.00025 BTC at 46,540 (level 8)
  [dry-run] counter sell 0.00025 BTC at 46,545 (level 9)
[07:56:11.621] sell filled: 0.00025 BTC at 46,545 (level 9)
  [dry-run] counter buy 0.00025 BTC at 46,540 (level 8)
[07:56:25.446] buy filled: 0.00025 BTC at 46,570 (level 14)
  [dry-run] counter sell 0.00025 BTC at 46,575 (level 15)

Stopping the grid...

Summary (dry-run): 12 fills, 7 completed grids, gross grid profit about 0.0088 USD before fees.
Resting grid orders: 24.
Dry-run: no orders were submitted. Add --live to place this grid.
```

In the dry-run, a simulated buy fills when a trade prints at or below its price, and a simulated sell fills when a trade prints at or above its price.

### run (live)

```bash
# Place the grid on testnet first
node dist/cli.js run BTC --lower 44000 --upper 49000 --grids 10 --notional 25 --testnet --live

# Place the grid on mainnet and stop after one hour
node dist/cli.js run ETH --lower 1400 --upper 1700 --grids 12 --spacing geometric --notional 20 --duration 3600 --live
```

Live mode subscribes to your `userFills` feed before placing the grid. When a grid buy fills, a post-only sell is placed one level higher; when a grid sell fills, a post-only buy is placed one level lower. Fills at the edge of the range hold the position until price returns. If the account already has open orders for the coin, live mode stops and asks you to cancel them first, so the grid starts from a clean book.

### status

```bash
node dist/cli.js status --address 0xYourAccountAddress
node dist/cli.js status --coin BTC --json
```

Shows account value, margin used, withdrawable balance, open positions and open orders, optionally filtered by coin.

### cancel

```bash
# Dry-run: lists the orders that would be cancelled
node dist/cli.js cancel --coin BTC

# Cancel them
node dist/cli.js cancel --coin BTC --live
```

## How the grid works

1. The range between `--lower` and `--upper` is split into `--grids` intervals, giving `--grids + 1` levels.
2. Levels below the current mid price become buy orders, levels above become sell orders.
3. Each filled buy is paired with a sell one level higher, and each filled sell with a buy one level lower. The price difference between the two levels, multiplied by the order size, is the gross profit of that grid.

## Security

- Use a dedicated Hyperliquid API Wallet (Agent Wallet) for `HYPERLIQUID_PRIVATE_KEY`. API wallets can trade on behalf of your account and have no withdrawal permissions.
- Never use your main wallet private key, and never commit `.env` or share private keys.
- `run` and `cancel` are dry-runs by default. Review the dry-run output before adding `--live`.
- Start on testnet with `--testnet` and small sizes before running a live grid on mainnet.
- Grid trading holds inventory when price trends out of the range. Choose a range and order size that fit the margin you want to commit.

## Development

```bash
npm run typecheck   # strict TypeScript checks
npm run build       # compile to dist/
npm test            # unit tests with node:test
```

The unit tests cover grid level spacing, neutral and long order placement, counter orders, the minimum order notional, price and size formatting, and CLI argument parsing.

## Resources

- [`@siebly/hyperliquid-api` on npm](https://www.npmjs.com/package/@siebly/hyperliquid-api)
- [Hyperliquid TypeScript SDK docs](https://docs.siebly.com/hyperliquid/)
- [Siebly SDK overview](https://siebly.io/)
- [Siebly blog](https://blog.siebly.io/)

## Licence

[MIT](LICENSE)
