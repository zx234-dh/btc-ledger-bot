# Strategy: early probe, fast exits

## The bet in one paragraph

Fifteen-minute alt/BTC returns mean-revert (lag-1 autocorrelation is
−0.13 for ETH and −0.16 for SOL on the practice window), while the real
money arrives in multi-hour bursts that no short-horizon signal can
foresee: on the practice window (2026-12-01–04) all three assets were
flat for two and a half days, then rose 7–10% in the last 12 hours.
So the bot is **long early** with a modest probe, **rides** whatever
trend shows up, and **cuts fast** when the tape turns. The score is
`final BTC × (1 − worst drawdown)`, so the exits matter as much as the
entries: a 10% drawdown costs as much as giving back 10% of the final
balance.

## Rules

All decisions are per asset (ETH, SOL, RAY), in lockstep, one decision
per candle line. The bot keeps an exact shadow ledger (BigInt pBTC) of
its own BTC balance, quantities and pending fills, mirroring the
replay's arithmetic, so the portfolio-level drawdown brake uses true
equity, not an estimate.

1. **Warm-up.** No entries before 8 closes (2h) of history.
2. **Probe entry.** When flat and the 8-candle return is above −2%
   (not crashing), buy **25% of total holdings** in that asset.
   Maximum total exposure is capped at 90% of equity.
3. **Sharp-drop exit.** While holding, if the 4-candle (1h) return
   falls below **−2.5%**, sell 100% at once.
4. **Trailing stop.** While holding, if the close falls **6%** below
   the highest close since entry, sell 100%. (Revised 2026-12-09 from
   5% to 6%: on the practice window the two levels never bind
   differently, but on the inverted down-market stress test 6%
   avoids two whipsaw stop-outs — 6 trades instead of 8 — and lifts
   the down-market score from 0.935 to 0.944 with no cost anywhere
   else. 7% and 8% give identical decisions, so 6% is the smallest
   loosening that captures the benefit.)
5. **Drawdown brake.** If portfolio equity falls more than **5%**
   below its running peak, sell everything and stay flat for 24
   steps (6h).
6. **Strict re-entry.** After any exit, the bot only re-enters when
   the close is above its 48-candle average (12h) **and** the
   24-candle (6h) return is positive — so it cannot buy into a
   falling market again and again.

No scale-in, no leverage, no shorting (the market only allows long
positions in the three assets plus BTC cash). No randomness, no clock,
no network: the bot is a pure function of the candle stream, so its
two grading runs always agree.

## Why not plain momentum?

The kit's momentum baseline (buy 20% on an up candle, sell 100% on a
down candle) scores **0.621** on the practice window with a 21.2%
drawdown and 440 trades: at 15-minute horizons the signal is
backwards (negative autocorrelation) and the fees eat it alive.
Slow-trend (SMA crossover) variants scored 0.98–1.02: they enter 12h
late and miss the burst. Buy-and-hold scores 1.050 but loses 16
points in a down market (0.838 on the inverted practice window).

## Measured results (practice window, exact replay)

Local grading uses the kit's own reviewed `LedgerEngine`
(`sim/btc-ledger/ledger.ts`) driven over the practice dataset — the
same arithmetic as `grade-local`, without Docker:

| entry | score (BTC) | final BTC | worst drawdown | trades |
| --- | --- | --- | --- | --- |
| hold baseline | 1.000000 | 1.000000 | 0.00% | 0 (ineligible) |
| momentum baseline | 0.620892 | 0.787967 | 21.20% | 440 |
| buy-and-hold 30% × 3 | 1.0496 | 1.0735 | 2.23% | 3 |
| **this bot (probe 25, trail 6%)** | **1.046039** | **1.065964** | **1.87%** | **5** |
| variant probe 30 | 1.055035 | 1.079206 | 2.24% | 5 |
| variant trail 4% | 1.042507 | 1.061125 | 1.75% | 7 |
| variant trail 5% (previous) | 1.046039 | 1.065964 | 1.87% | 5 |

Stress tests (same strategy, transformed practice data, exact replay):

| scenario | probe 25, trail 5% (before) | probe 25, trail 6% (now) |
| --- | --- | --- |
| full practice window | 1.0460 | 1.0460 |
| first half only (flat) | 0.9876 | 0.9876 |
| second half only (rally) | 1.0358 | 1.0358 |
| inverted returns (down market) | 0.9352 | 0.9436 |

The 25% probe was chosen over the 30% probe: it gives up ~0.9
points in an up market but keeps ~1.2 points more in a down market,
with the lowest drawdown of any variant. (Probe 30 stress scores for
reference: full 1.0550, first half 0.9852, second half 1.0427,
inverted 0.9226.) Parameters were kept coarse
(25%, 6%, 2.5%) and were not fine-tuned to the third decimal — the
final window is a different three days, and overfit parameters would
not survive it.

## Risks / what could go wrong

- **A down-trend final window.** The probe loses ~2% before the
  stops fire; the stress test says the score would land near 0.94,
  still well above a buy-and-hold entry (~0.84).
- **A gap down at the open.** Fills happen at the next candle's
  open, so a sharp overnight-style gap costs more than the stop
  level. The 5% brake bounds the damage.
- **Missing candles.** If an asset has no candle at the next step,
  a pending order is rejected and the bot's shadow ledger clears it
  exactly as the replay does; the bot never sends a second decision
  for one line.
- **Chop.** In a flat window the bot scores ~0.99 (a few small
  stop-outs and fees); the main cost is the probe's exposure to
  noise, bounded by the 6% trailing stop and brake.
