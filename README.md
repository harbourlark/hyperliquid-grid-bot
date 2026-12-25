# hyperliquid-grid-bot

![hyperliquid-grid-bot demo: live ETH grid plan and dry-run simulation](https://raw.githubusercontent.com/harbourlark/hyperliquid-grid-bot/main/assets/demo.gif)

A TypeScript grid trading bot for Hyperliquid perpetuals, powered by [`@siebly/hyperliquid-api`](https://www.npmjs.com/package/@siebly/hyperliquid-api), the leading community maintained open-source SDK for Hyperliquid.

It builds arithmetic or geometric grids across a price range, places post-only buy orders below the mid price and sell orders above it, and pairs each fill with a counter order one grid level away. A dry-run mode simulates the same fill and counter order logic against the live trade stream, so you can watch a grid work before any order is sent.

## Features

- **Grid planning**: `plan` prints every level with its side, price, size, USD notional and distance from the live mid, plus the grid step and the gross profit of one completed buy and sell pair.
- **Arithmetic and geometric spacing**: equal price steps, or equal percentage steps for wide ranges.
- **Neutral, long and short grids**: neutral places buys and sells, long places buys only, short places sells only.
- **Sizing per level**: a fixed coin size with `--size`, or a USD value per order with `--notional`. Orders below the 10 USD minimum are flagged before anything is sent.
- **Live order book preview** (v1.1.0): `--book` adds the live L2 order book to `plan` and `run`, with the best bid, best ask, spread in basis points and visible depth. For every grid order it shows whether a post-only order would rest or cross the spread, the visible depth ahead of it, and the maker and taker fee for that level, plus the net profit of one completed grid after maker fees and after taker fees.
- **Safety stops** (v1.1.0): `--stop-below` and `--stop-above` stop a running grid when a trade prints at or beyond the bound. In live mode the resting grid orders are cancelled on the way out, unless `--keep-orders` is set.
- **Exposure cap** (v1.1.0): `--max-notional-usd` keeps the total USD notional of resting grid orders within a limit. The grid does not start when the initial orders exceed the cap, and counter orders that would exceed it are skipped.
- **JSON export** (v1.1.0): `plan --export <PATH>` writes the plan, and the order book preview when `--book` is set, to a JSON file for spreadsheets, dashboards or backtests.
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
hl-grid plan   <COIN> --lower <PRICE> --upper <PRICE> --grids <N> (--size <SIZE> | --notional <USD>) [--spacing arithmetic|geometric] [--mode neutral|long|short] [--book] [--max-notional-usd <USD>] [--json] [--export <PATH>] [--testnet]
hl-grid run    <COIN> --lower <PRICE> --upper <PRICE> --grids <N> (--size <SIZE> | --notional <USD>) [--spacing arithmetic|geometric] [--mode neutral|long|short] [--book] [--max-notional-usd <USD>] [--stop-below <PRICE>] [--stop-above <PRICE>] [--duration <SECONDS>] [--dry-run] [--live] [--keep-orders] [--testnet]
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

### plan with the live order book preview (v1.1.0)

```bash
node dist/cli.js plan ETH --lower 1400 --upper 1600 --grids 10 --spacing geometric --notional 25 --book --max-notional-usd 400 --export grid-plan.json
```

Example output from Hyperliquid mainnet:

```text
ETH neutral grid (mainnet), 10 grids, geometric spacing
Range 1,400 to 1,600   Mid 1,489.05   szDecimals 4, asset index 1

Level  Side    Price    Size  Notional (USD)  From mid
-----  ----  -------  ------  --------------  --------
   10  sell    1,600  0.0156           24.96    +7.45%
    9  sell  1,578.8  0.0158           24.95    +6.03%
    8  sell  1,557.8   0.016           24.92    +4.62%
    7  sell  1,537.2  0.0162           24.90    +3.23%
    6  sell  1,516.8  0.0164           24.88    +1.86%
    5  sell  1,496.7  0.0167           24.99    +0.51%
    4  buy   1,476.8  0.0169           24.96    -0.82%
    3  buy   1,457.2  0.0171           24.92    -2.14%
    2  buy   1,437.9  0.0173           24.88    -3.44%
    1  buy   1,418.8  0.0176           24.97    -4.72%
    0  buy     1,400  0.0178           24.92    -5.98%

Orders: 5 buy, 6 sell   Buy notional 124.64 USD   Sell notional 149.60 USD
Grid step: 1.340 to 1.348%   Gross profit per completed grid: 0.3337 to 0.3363 USD, before fees
Exposure cap: 400.00 USD   Resting grid notional at start: 274.25 USD

Live ETH L2 order book (mainnet)
Best bid 1,489   Best ask 1,489.1   Spread 0.1 (0.67 bps)
Visible depth: 10,346,712.21 USD on the bid side, 11,226,385.25 USD on the ask side (top 20 levels each)
Fees (base schedule): maker 0.015%, taker 0.045%

Level  Side    Price    Size  Notional (USD)  Post-only  Depth ahead  Depth ahead (USD)  Maker fee  Taker fee
-----  ----  -------  ------  --------------  ---------  -----------  -----------------  ---------  ---------
   10  sell    1,600  0.0156           24.96  rests       76543.9636     116,241,600.47     0.0037     0.0112
    9  sell  1,578.8  0.0158           24.95  rests       72839.4531     110,347,919.13     0.0037     0.0112
    8  sell  1,557.8   0.016           24.92  rests       69270.3807     104,767,024.97     0.0037     0.0112
    7  sell  1,537.2  0.0162           24.90  rests       63189.9066      95,396,077.02     0.0037     0.0112
    6  sell  1,516.8  0.0164           24.88  rests       40895.6006      61,428,738.88     0.0037     0.0112
    5  sell  1,496.7  0.0167           24.99  rests       22883.5202      34,159,767.79     0.0037     0.0112
    4  buy   1,476.8  0.0169           24.96  rests       28676.2471      42,548,384.93     0.0037     0.0112
    3  buy   1,457.2  0.0171           24.92  rests       54727.7458      80,562,571.92     0.0037     0.0112
    2  buy   1,437.9  0.0173           24.88  rests       68530.4413     100,527,651.14     0.0037     0.0112
    1  buy   1,418.8  0.0176           24.97  rests       80009.4169     116,929,759.10     0.0037     0.0112
    0  buy     1,400  0.0178           24.92  rests       86853.3745     126,547,013.47     0.0037     0.0112

Post-only check: 11 orders would rest, 0 would cross the spread.
Per completed grid: gross 0.3337 to 0.3363 USD, maker fees 0.0075 to 0.0075 USD, net after maker fees 0.3262 to 0.3288 USD, net after taker fees 0.3112 to 0.3137 USD
Depth ahead is the visible size on the same side at prices equal to or better than the grid order, read from the full precision book near the mid and from aggregated books further away.

Plan only: no orders were submitted. Use "run" for a dry-run simulation or "run --live" to place the grid.
Plan exported to grid-plan.json
```

The preview reads the live `l2Book` through `@siebly/hyperliquid-api`, at full precision near the mid and aggregated with `nSigFigs` further away, so depth ahead covers grid levels across the whole range. Fee rates come from the perpetual fee schedule, or from your account's own rates when `HYPERLIQUID_ACCOUNT_ADDRESS` is set. The exported JSON file holds the levels, orders, exposure cap, order book snapshot, fee rates, the preview for each level and the profit of each completed grid.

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

### run (dry-run) with order book preview, exposure cap and safety stops (v1.1.0)

```bash
node dist/cli.js run ETH --lower 1480 --upper 1500 --grids 20 --notional 12 --book --dry-run --duration 150 --stop-below 1470 --stop-above 1491 --max-notional-usd 300
```

Example output from the dry-run simulation on the live ETH trade stream on mainnet:

```text
ETH neutral grid (mainnet), 20 grids, arithmetic spacing
Range 1,480 to 1,500   Mid 1,488.75   szDecimals 4, asset index 1

Level  Side  Price    Size  Notional (USD)  From mid
-----  ----  -----  ------  --------------  --------
   20  sell  1,500   0.008           12.00    +0.76%
   19  sell  1,499   0.008           11.99    +0.69%
   18  sell  1,498   0.008           11.98    +0.62%
   17  sell  1,497   0.008           11.98    +0.55%
   16  sell  1,496   0.008           11.97    +0.49%
   15  sell  1,495   0.008           11.96    +0.42%
   14  sell  1,494   0.008           11.95    +0.35%
   13  sell  1,493   0.008           11.94    +0.29%
   12  sell  1,492   0.008           11.94    +0.22%
   11  sell  1,491   0.008           11.93    +0.15%
   10  sell  1,490   0.008           11.92    +0.08%
    9  sell  1,489   0.008           11.91    +0.02%
    8  buy   1,488   0.008           11.90    -0.05%
    7  buy   1,487   0.008           11.90    -0.12%
    6  buy   1,486   0.008           11.89    -0.18%
    5  buy   1,485   0.008           11.88    -0.25%
    4  buy   1,484   0.008           11.87    -0.32%
    3  buy   1,483   0.008           11.86    -0.39%
    2  buy   1,482   0.008           11.86    -0.45%
    1  buy   1,481  0.0081           12.00    -0.52%
    0  buy   1,480  0.0081           11.99    -0.59%

Orders: 9 buy, 12 sell   Buy notional 107.14 USD   Sell notional 143.47 USD
Grid step: 0.067 to 0.068%   Gross profit per completed grid: 0.0080 to 0.0081 USD, before fees
Exposure cap: 300.00 USD   Resting grid notional at start: 250.62 USD
Safety stops: below 1,470, above 1,491

Mode: dry-run


Live ETH L2 order book (mainnet)
Best bid 1,488.7   Best ask 1,488.8   Spread 0.1 (0.67 bps)
Visible depth: 9,649,341.04 USD on the bid side, 10,997,953.41 USD on the ask side (top 20 levels each)
Fees (base schedule): maker 0.015%, taker 0.045%

Level  Side  Price    Size  Notional (USD)  Post-only  Depth ahead  Depth ahead (USD)  Maker fee  Taker fee
-----  ----  -----  ------  --------------  ---------  -----------  -----------------  ---------  ---------
   20  sell  1,500   0.008           12.00  rests       27735.0838      41,425,049.07     0.0018     0.0054
   19  sell  1,499   0.008           11.99  rests       27401.6226      40,924,857.27     0.0018     0.0054
   18  sell  1,498   0.008           11.98  rests       26500.2331      39,573,674.41     0.0018     0.0054
   17  sell  1,497   0.008           11.98  rests       24194.2835      36,119,361.91     0.0018     0.0054
   16  sell  1,496   0.008           11.97  rests       22171.7765      33,091,668.93     0.0018     0.0054
   15  sell  1,495   0.008           11.96  rests       18637.4226      27,804,275.50     0.0018     0.0054
   14  sell  1,494   0.008           11.95  rests       17287.0524      25,785,472.05     0.0018     0.0054
   13  sell  1,493   0.008           11.94  rests       14401.6896      21,474,740.03     0.0018     0.0054
   12  sell  1,492   0.008           11.94  rests       12810.6735      19,099,352.99     0.0018     0.0054
   11  sell  1,491   0.008           11.93  rests        7972.0443      11,880,118.22     0.0018     0.0054
   10  sell  1,490   0.008           11.92  rests        4945.2176       7,365,333.40     0.0018     0.0054
    9  sell  1,489   0.008           11.91  rests        1254.6119       1,867,965.64     0.0018     0.0054
    8  buy   1,488   0.008           11.90  rests        1588.9264       2,364,637.69     0.0018     0.0054
    7  buy   1,487   0.008           11.90  rests        5963.2759       8,871,341.51     0.0018     0.0054
    6  buy   1,486   0.008           11.89  rests        9164.5394      13,626,057.75     0.0018     0.0053
    5  buy   1,485   0.008           11.88  rests       11728.1473      17,433,015.48     0.0018     0.0053
    4  buy   1,484   0.008           11.87  rests       16166.9473      24,020,194.68     0.0018     0.0053
    3  buy   1,483   0.008           11.86  rests       20927.1000      31,079,501.14     0.0018     0.0053
    2  buy   1,482   0.008           11.86  rests       22085.2330      32,795,854.24     0.0018     0.0053
    1  buy   1,481  0.0081           12.00  rests       24143.9049      35,844,747.33     0.0018     0.0054
    0  buy   1,480  0.0081           11.99  rests       25687.5414      38,129,329.35     0.0018     0.0054

Post-only check: 21 orders would rest, 0 would cross the spread.
Per completed grid: gross 0.0080 to 0.0081 USD, maker fees 0.0036 to 0.0036 USD, net after maker fees 0.0044 to 0.0045 USD, net after taker fees -0.0028 to -0.0027 USD
Depth ahead is the visible size on the same side at prices equal to or better than the grid order, read from the full precision book near the mid and from aggregated books further away.
Safety stops active: the grid stops when an ETH trade prints at or below 1,470 or at or above 1,491.
Simulating fills from the live ETH trade stream on mainnet.

Dry-run: 21 grid orders are simulated as resting. No orders were submitted.

[12:55:04.847] sell filled: 0.008 ETH at 1,489 (level 9)
  Counter buy at level 8 is already resting, skipping.
[12:56:26.469] buy filled: 0.008 ETH at 1,488 (level 8)
  [dry-run] counter sell 0.008 ETH at 1,489 (level 9)
[12:56:55.495] sell filled: 0.008 ETH at 1,489 (level 9)
  [dry-run] counter buy 0.008 ETH at 1,488 (level 8)

Stopping the grid...

Summary (dry-run): 3 fills, 2 completed grids, gross grid profit about 0.0160 USD before fees.
Resting grid orders: 20.
Dry-run: no orders were submitted. Add --live to place this grid.
```

Safety stops follow the live trade stream in dry-run and live mode. Example output when a stop is reached:

```text
Safety stops: above 1,489.3

Mode: dry-run

Safety stops active: the grid stops when an ETH trade prints at or above 1,489.3.
Simulating fills from the live ETH trade stream on mainnet.

Dry-run: 11 grid orders are simulated as resting. No orders were submitted.


[13:01:40.293] Safety stop: ETH traded at 1,489.3, at or above --stop-above 1,489.3.

Stopping the grid...

Summary (dry-run): 0 fills, 0 completed grids, gross grid profit about 0.0000 USD before fees.
Resting grid orders: 11.
Stopped by the safety stop above 1,489.3.
Dry-run: no orders were submitted. Add --live to place this grid.
```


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
- Set `--stop-below`, `--stop-above` and `--max-notional-usd` to match the range and margin you have planned for the grid.

## Development

```bash
npm run typecheck   # strict TypeScript checks
npm run build       # compile to dist/
npm test            # unit tests with node:test
```

The unit tests cover grid level spacing, neutral and long order placement, counter orders, the minimum order notional, price and size formatting, CLI argument parsing, the order book preview with depth ahead and fee estimates, safety stops and the exposure cap.

## Resources

- [`@siebly/hyperliquid-api` on npm](https://www.npmjs.com/package/@siebly/hyperliquid-api)
- [Hyperliquid API SDK documentation](https://docs.siebly.com/hyperliquid/)
- [Siebly SDK overview](https://siebly.io/)
- [Siebly blog](https://blog.siebly.io/)
- Video walkthrough: [Hyperliquid Grid Bot in TypeScript: SDK Tutorial](https://youtu.be/qzyy4HSg294)

## Licence

[MIT](LICENSE)
