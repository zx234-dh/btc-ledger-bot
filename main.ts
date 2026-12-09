// BTC Ledger bot: early probe + scale-free trend ride with fast crash exits.
//
// Idea: 15-minute alt/BTC returns mean-revert (lag-1 autocorrelation is
// negative on the practice window), while the big money comes in multi-hour
// bursts that no short-horizon signal can foresee. So the bot is long early
// (a modest probe), rides the trend, and cuts fast when the tape turns:
// a 4-candle sharp-drop exit, a 5% trailing stop, and a portfolio-level
// drawdown brake. After an exit it only re-enters on a confirmed recovery
// (above the 48-candle average with a positive 24-candle return), so it
// cannot buy into a falling market over and over. Score = final BTC x
// (1 - worst drawdown), so the exits matter as much as the entries.
//
// Everything is deterministic: no randomness, no clock, no network. Prices
// are compared as BigInt pBTC where money is at stake (the shadow ledger);
// floats are used only for signal ratios (SMA / returns), which are
// deterministic IEEE arithmetic on the same inputs.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle per line on stdin,
// one JSON decision per line on stdout, in lockstep, until EOF, then exit.
//   in:  {"asset":"ETH"|"SOL"|"RAY","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//   out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}  (N whole, 20..100)

const STEP_MS = 15 * 60_000;
const PBTC = 10n ** 12n;
const FEE_NUM = 9970n; // 0.3% fee: keep 9970/10000
const FEE_DEN = 10_000n;
const HOLD = { action: 'hold' } as const;

// ---- tuned parameters (chosen on the practice window, kept coarse so the
// ---- strategy generalises; see STRATEGY.md for the sensitivity table) ----
const WARMUP = 8; // candles of history before the first entry (2h)
const PROBE_PCT = 25; // % of total holdings bought per asset on entry
const TRAIL_PCT = 5; // trailing stop: sell when close falls this % below the position high
const SHARP_DROP = -0.025; // 4-candle return below this exits at once (-2.5% in 1h)
const CRASH_RET = -0.02; // 8-candle return below this blocks a new entry (-2% in 2h)
const BRAKE_DD_PCT = 5; // portfolio drawdown above this sells everything (5%)
const BRAKE_COOL = 24; // steps to stay flat after the brake (6h)
const REENTRY_SMA = 48; // re-entry needs close above this SMA (12h)
const REENTRY_RET_N = 24; // ... and a positive return over this many candles (6h)
const MAX_EXP_PCT = 90; // cap total position value at this % of equity

interface AssetState {
  closes: number[]; // closes in BTC (float), oldest first
  pending: { side: 'buy' | 'sell'; amount: bigint; t: number } | null; // order decided last step, not yet filled
  qty: bigint; // pico-units held (shadow ledger)
  latest: bigint; // latest close, pBTC per unit
  high: number; // highest close since entry, BTC (float)
  stopped: boolean; // exited by stop/brake and awaiting a confirmed re-entry
}

const states = new Map<string, AssetState>();
function stateOf(asset: string): AssetState {
  let s = states.get(asset);
  if (s === undefined) {
    s = { closes: [], pending: null, qty: 0n, latest: 0n, high: 0, stopped: false };
    states.set(asset, s);
  }
  return s;
}

// ---- shadow ledger (mirrors the replay's arithmetic exactly) ----
let btc = PBTC; // BTC balance, pBTC
let peakEq = PBTC; // highest equity seen, pBTC
let coolUntil = -1; // step index until which entries are paused after the brake
let stepIdx = -1;
let lastT = -1;

const afterFee = (x: bigint): bigint => (x * FEE_NUM) / FEE_DEN;
const valueOf = (qty: bigint, price: bigint): bigint => (qty * price) / PBTC;

/** Equity now: BTC balance + every position at its latest close, no fee. */
function equity(): bigint {
  let e = btc;
  for (const s of states.values()) if (s.qty > 0n) e += valueOf(s.qty, s.latest);
  return e;
}

/** Total position value (no fee) as a fraction of equity, in percent (float). */
function exposurePct(): number {
  const e = equity();
  if (e === 0n) return 100;
  let pos = 0n;
  for (const s of states.values()) if (s.qty > 0n) pos += valueOf(s.qty, s.latest);
  return Number((pos * 10_000n) / e) / 100;
}

/** Apply (or reject) this asset's pending order against this line's open. */
function resolvePending(s: AssetState, t: number, open: bigint): void {
  const p = s.pending;
  s.pending = null;
  if (p === null) return;
  if (t !== p.t + STEP_MS) return; // no candle at the next step: rejected, nothing changes
  if (p.side === 'buy') {
    const q = (afterFee(p.amount) * PBTC) / open;
    if (q === 0n) return; // zero-qty fill: rejected, takes no BTC
    btc -= p.amount;
    s.qty += q;
  } else {
    const gross = valueOf(p.amount, open);
    btc += afterFee(gross);
    s.qty -= p.amount;
  }
}

const sma = (xs: number[], n: number): number | null => {
  if (xs.length < n) return null;
  let s = 0;
  for (let i = xs.length - n; i < xs.length; i++) s += xs[i]!;
  return s / n;
};
const retN = (xs: number[], n: number): number | null =>
  xs.length <= n ? null : xs[xs.length - 1]! / xs[xs.length - 1 - n]! - 1;

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tN = t as number;
  if (tN !== lastT) {
    stepIdx += 1;
    lastT = tN;
  }
  const s = stateOf(asset as string);
  const openB = BigInt(open as string);
  const closeB = BigInt(close as string);
  const closeF = Number(closeB) / 1e12;

  // 1. Settle this asset's pending order against this candle's open, then
  //    record the new close.
  resolvePending(s, tN, openB);
  s.latest = closeB;
  s.closes.push(closeF);

  // 2. Portfolio drawdown brake (exact BigInt equity).
  const eq = equity();
  if (eq > peakEq) peakEq = eq;
  if ((peakEq - eq) * 100n > peakEq * BigInt(BRAKE_DD_PCT)) {
    coolUntil = stepIdx + BRAKE_COOL;
    peakEq = eq;
    if (s.qty > 0n) {
      s.high = 0;
      s.stopped = true;
      s.pending = { side: 'sell', amount: s.qty, t: tN };
      return { action: 'sell', pct: 100 };
    }
    return HOLD;
  }
  if (stepIdx < coolUntil) return HOLD;

  const held = s.qty > 0n;
  if (held) {
    s.stopped = false;
    if (closeF > s.high) s.high = closeF;
    // Sharp drop over the last hour: exit at once.
    const r4 = retN(s.closes, 4);
    if (r4 !== null && r4 < SHARP_DROP) {
      s.high = 0;
      s.stopped = true;
      s.pending = { side: 'sell', amount: s.qty, t: tN };
      return { action: 'sell', pct: 100 };
    }
    // Trailing stop below the position's high.
    if (closeF < s.high * (1 - TRAIL_PCT / 100)) {
      s.high = 0;
      s.stopped = true;
      s.pending = { side: 'sell', amount: s.qty, t: tN };
      return { action: 'sell', pct: 100 };
    }
    return HOLD;
  }

  // 3. Not holding: enter, unless the tape says no.
  if (s.closes.length < WARMUP) return HOLD;
  const r8 = retN(s.closes, 8);
  if (r8 !== null && r8 < CRASH_RET) return HOLD; // falling hard: do not catch it
  if (s.stopped) {
    // Strict re-entry: only on a confirmed recovery.
    const s48 = sma(s.closes, REENTRY_SMA);
    const r24 = retN(s.closes, REENTRY_RET_N);
    if (s48 === null || r24 === null || !(closeF > s48 && r24 > 0)) return HOLD;
    s.stopped = false;
  }
  if (exposurePct() >= MAX_EXP_PCT) return HOLD;
  // Never send a buy the replay would reject for lack of BTC: spend is
  // 25% of equity, and at most 90% of equity is ever in positions.
  const spend = (eq * BigInt(PROBE_PCT)) / 100n;
  let waiting = 0n;
  for (const o of states.values()) if (o.pending?.side === 'buy') waiting += o.pending.amount;
  if (spend > btc - waiting || spend <= 0n) return HOLD;
  s.high = closeF;
  s.pending = { side: 'buy', amount: spend, t: tN };
  return { action: 'buy', pct: PROBE_PCT };
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
