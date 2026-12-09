[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/zx234-dh/btc-ledger-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/zx234-dh/btc-ledger-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

# BTC Ledger bot

Entry for make.fun's **BTC Ledger: Trade 14 Assets, Keep the Most BTC**
([bounty page](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4),
`u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4`, $50,
entries close 2026-12-11T12:00Z).

The bot starts with 1 BTC of paper money and trades ETH, SOL and RAY
against BTC on 15-minute candles. Score = final BTC × (1 − worst
drawdown). See `STRATEGY.md` for the full reasoning.

## Files

- `main.ts` — the bot (Node 22 TypeScript, no dependencies, no imports).
  Reads candle lines on stdin, writes one decision per line on stdout.
- `STRATEGY.md` — how the bot decides, parameters, measured results.
- `LICENSE` — MIT.

## Run it

```sh
node main.ts < candles.ndjson   # one JSON candle per line, decisions on stdout
```

## Grade it locally

From the downloaded kit directory:

```sh
node cli/makefun.mjs grade-local --kit . --bot <path to this repo> --driver docker
```

(Or replay the practice dataset with the kit's own `LedgerEngine`;
the score on the practice window is **1.046039 BTC**, final 1.065964
BTC, worst drawdown 1.87%, 5 trades, 0 rejected decisions, deterministic
across runs — versus 0.620892 for the kit's momentum baseline.)

## Notes for submission

- Create the repository **after** the competition opened (2026-12-04),
  public, under the GitHub login linked to the make.fun account, so no
  `.makefun/owner.json` claim file is needed.
- Bundle the agent sessions that built this repo with the kit's
  `bundle` command and submit with `submit`; max 5 entries/day.
