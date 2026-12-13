import type {
  EvaluatedSniperCandidate,
  PreMarketCandidate,
  SniperIntradayQuote,
} from './daytradeSniper';
import { normalizeStockCode } from './stockHelpers';

export const MAX_SNAPSHOTS_PER_STOCK = 60;
export const SIGNAL_COOLDOWN_MS = 90_000;

export interface QuoteSnapshot {
  timestampMs: number;
  taipeiTimeText: string;
  price: number;
  vwap: number;
  volumeLots: number;
  dayHigh: number;
  dayLow: number;
  biasPct: number;
}

export type SnapshotBufferMap = Record<string, QuoteSnapshot[]>;

export type FiveMinDirection =
  | 'bullish'
  | 'overheated'
  | 'weak'
  | 'accumulating'
  | 'outside_window'
  | 'eliminated';

export type OneMinTriggerType =
  | 'PULLBACK_REBOUND'
  | 'BREAKOUT_VOLUME'
  | 'WEAKNESS_ALERT';

export interface DualTimeframeSignalResult {
  code: string;
  snapshotCount: number;
  fiveMinDirection: FiveMinDirection;
  fiveMinLabel: string;
  oneMinSignal: OneMinTriggerType | null;
  oneMinLabel: string;
  oneMinMessage: string | null;
  triggeredAt: string | null;
  biasPct: number | null;
}

export interface SignalAlertRecord {
  id: string;
  code: string;
  name: string;
  signalType: OneMinTriggerType;
  label: string;
  message: string;
  price: number;
  vwap: number;
  taipeiTimeText: string;
  timestampMs: number;
}

function getTaipeiClockParts(now: Date = new Date()): {
  totalSec: number;
  timeText: string;
} {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const second = Number(parts.find((p) => p.type === 'second')?.value ?? '0');
  const pad = (n: number) => String(n).padStart(2, '0');

  return {
    totalSec: hour * 3600 + minute * 60 + second,
    timeText: `${pad(hour)}:${pad(minute)}:${pad(second)}`,
  };
}

/**
 * 判斷台北時間是否位於 09:10:00 ~ 10:15:00 黃金操作窗
 */
export function isInGoldenWindowTaipei(now: Date = new Date()): boolean {
  const { totalSec } = getTaipeiClockParts(now);
  const t0910 = 9 * 3600 + 10 * 60;
  const t1015 = 10 * 3600 + 15 * 60;
  return totalSec >= t0910 && totalSec < t1015;
}

function isValidPositive(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val > 0;
}

/**
 * 依台北時間為每檔候選股追加一筆 10 秒報價快照（環形緩衝，每檔最多保留最近 60 筆）
 */
export function appendQuoteSnapshots(
  prevMap: SnapshotBufferMap,
  quotesMap: Record<string, SniperIntradayQuote>,
  now: Date = new Date()
): SnapshotBufferMap {
  const timestampMs = now.getTime();
  const { timeText: taipeiTimeText } = getTaipeiClockParts(now);
  let changed = false;
  const nextMap: SnapshotBufferMap = { ...prevMap };

  for (const [rawCode, quote] of Object.entries(quotesMap)) {
    const code = normalizeStockCode(rawCode);
    if (!quote || !isValidPositive(quote.currentPrice) || !isValidPositive(quote.vwap)) {
      continue;
    }

    const price = quote.currentPrice;
    const vwap = quote.vwap;
    const biasPct = Number((((price - vwap) / vwap) * 100).toFixed(2));
    if (!Number.isFinite(biasPct)) continue;

    const prevList = prevMap[code] ?? [];
    const lastSnap = prevList.length > 0 ? prevList[prevList.length - 1] : null;

    const volumeLots =
      typeof quote.volumeLots === 'number' &&
      Number.isFinite(quote.volumeLots) &&
      quote.volumeLots >= 0
        ? Math.round(quote.volumeLots)
        : (lastSnap?.volumeLots ?? 0);

    const dayHigh = isValidPositive(quote.high)
      ? quote.high
      : Math.max(price, lastSnap?.dayHigh ?? price);
    const dayLow = isValidPositive(quote.low)
      ? quote.low
      : Math.min(price, lastSnap?.dayLow ?? price);

    const snap: QuoteSnapshot = {
      timestampMs,
      taipeiTimeText,
      price,
      vwap,
      volumeLots,
      dayHigh,
      dayLow,
      biasPct,
    };

    // 避免 2 秒內重複寫入同一時間戳快照
    let updatedList: QuoteSnapshot[];
    if (lastSnap && timestampMs - lastSnap.timestampMs < 2000) {
      updatedList = [...prevList.slice(0, -1), snap];
    } else {
      updatedList = [...prevList, snap].slice(-MAX_SNAPSHOTS_PER_STOCK);
    }

    nextMap[code] = updatedList;
    changed = true;
  }

  return changed ? nextMap : prevMap;
}

/**
 * 評估單檔候選股的雙週期（5分K方向＋1分K扣板機）即時訊號
 * 純前端記憶體計算，零外部 API 額度消耗
 */
export function evaluateDualTimeframeSignal(
  item: EvaluatedSniperCandidate,
  snapshots: QuoteSnapshot[],
  options: {
    inGoldenWindow: boolean;
    wasPreviouslyActive: boolean;
  }
): DualTimeframeSignalResult {
  const code = normalizeStockCode(item.candidate.code);
  const count = snapshots.length;

  if (!options.inGoldenWindow) {
    return {
      code,
      snapshotCount: count,
      fiveMinDirection: 'outside_window',
      fiveMinLabel: '非 09:10–10:15 黃金窗',
      oneMinSignal: null,
      oneMinLabel: '黃金窗外待機',
      oneMinMessage: null,
      triggeredAt: null,
      biasPct: item.biasPct,
    };
  }

  const isEliminated = item.status === 'eliminated';
  if (isEliminated && !options.wasPreviouslyActive) {
    return {
      code,
      snapshotCount: count,
      fiveMinDirection: 'eliminated',
      fiveMinLabel: '已淘汰（不監控）',
      oneMinSignal: null,
      oneMinLabel: '不觸發訊號',
      oneMinMessage: null,
      triggeredAt: null,
      biasPct: item.biasPct,
    };
  }

  if (count < 3) {
    return {
      code,
      snapshotCount: count,
      fiveMinDirection: 'accumulating',
      fiveMinLabel: `資料累積中（${count}/3）`,
      oneMinSignal: null,
      oneMinLabel: '等待快照累積',
      oneMinMessage: null,
      triggeredAt: null,
      biasPct: item.biasPct,
    };
  }

  const latest = snapshots[count - 1];
  const prev = snapshots[count - 2];

  if (
    !latest ||
    !prev ||
    !isValidPositive(latest.price) ||
    !isValidPositive(latest.vwap) ||
    !Number.isFinite(latest.biasPct)
  ) {
    return {
      code,
      snapshotCount: count,
      fiveMinDirection: 'accumulating',
      fiveMinLabel: '資料累積中',
      oneMinSignal: null,
      oneMinLabel: '等待有效報價',
      oneMinMessage: null,
      triggeredAt: null,
      biasPct: null,
    };
  }

  const { price, vwap, biasPct } = latest;

  // 1. 檢查 5 分 K 方向（大局）
  if (price < vwap) {
    // 檢查 1 分 K 轉弱警示：原本多頭結構下，現價跌破 vwap 且低於前幾筆低點
    const priorWindow = snapshots.slice(Math.max(0, count - 6), count - 1);
    const priorBullishCount = priorWindow.filter((s) => s.price >= s.vwap).length;
    const recentCompare = snapshots.slice(Math.max(0, count - 4), count - 1);
    const minRecentPrice = Math.min(...recentCompare.map((s) => s.price));

    if (priorBullishCount >= 2 && Number.isFinite(minRecentPrice) && price < minRecentPrice) {
      return {
        code,
        snapshotCount: count,
        fiveMinDirection: 'weak',
        fiveMinLabel: '5分K轉弱',
        oneMinSignal: 'WEAKNESS_ALERT',
        oneMinLabel: '1分K轉弱跌破均價',
        oneMinMessage: '1分K轉弱跌破均價，注意防守或停利',
        triggeredAt: latest.taipeiTimeText,
        biasPct,
      };
    }

    return {
      code,
      snapshotCount: count,
      fiveMinDirection: 'weak',
      fiveMinLabel: '5分K轉弱',
      oneMinSignal: null,
      oneMinLabel: '跌破均價・暫觀望',
      oneMinMessage: null,
      triggeredAt: null,
      biasPct,
    };
  }

  // 若先前活躍但目前已因其他硬風控被淘汰，不觸發進場扣板機
  if (isEliminated) {
    return {
      code,
      snapshotCount: count,
      fiveMinDirection: 'eliminated',
      fiveMinLabel: '已淘汰（不監控）',
      oneMinSignal: null,
      oneMinLabel: '不觸發訊號',
      oneMinMessage: null,
      triggeredAt: null,
      biasPct,
    };
  }

  if (biasPct > 0.8) {
    return {
      code,
      snapshotCount: count,
      fiveMinDirection: 'overheated',
      fiveMinLabel: '5分K偏多・乖離 >0.8%',
      oneMinSignal: null,
      oneMinLabel: '已拉高・等回測均價',
      oneMinMessage: null,
      triggeredAt: null,
      biasPct,
    };
  }

  // 5 分 K 多頭方向成立（price >= vwap 且 biasPct <= 0.8）
  // 計算近期 60~120 秒窗口（約前 6~12 筆 10 秒快照）與單期量變化
  const lookbackStart = Math.max(0, count - 13);
  const lookbackSnaps = snapshots.slice(lookbackStart, count - 1);
  const latestDeltaVol = Math.max(0, latest.volumeLots - prev.volumeLots);

  const priorDeltas: number[] = [];
  for (let i = Math.max(1, count - 11); i < count - 1; i += 1) {
    priorDeltas.push(Math.max(0, snapshots[i].volumeLots - snapshots[i - 1].volumeLots));
  }
  const avgDeltaVol =
    priorDeltas.length > 0
      ? priorDeltas.reduce((sum, d) => sum + d, 0) / priorDeltas.length
      : 0;

  // 2A. 放量過高（BREAKOUT_VOLUME）：單期量增高於近期平均，且現價創近期高點／突破早盤高點
  const prevRecentHigh = Math.max(...lookbackSnaps.map((s) => s.price));
  const prevDayHigh = prev.dayHigh;
  const hasVolumeSurge =
    latestDeltaVol > 0 &&
    (avgDeltaVol > 0 ? latestDeltaVol > avgDeltaVol * 1.15 : latestDeltaVol >= 10);
  const isBreakoutHigh =
    (Number.isFinite(prevRecentHigh) && price > prevRecentHigh) ||
    (isValidPositive(prevDayHigh) && price >= prevDayHigh && price > prev.price);

  if (hasVolumeSurge && isBreakoutHigh) {
    return {
      code,
      snapshotCount: count,
      fiveMinDirection: 'bullish',
      fiveMinLabel: '5分K多頭方向成立',
      oneMinSignal: 'BREAKOUT_VOLUME',
      oneMinLabel: '1分K放量過高',
      oneMinMessage: '1分K放量過高，順勢留意突破買點',
      triggeredAt: latest.taipeiTimeText,
      biasPct,
    };
  }

  // 2B. 回檔止穩（PULLBACK_REBOUND）：過去 60~120 秒內曾回測貼近 vwap（乖離 <= 0.35% 或靠近前低），
  //     近期低點未再破底、單期量增溫和且現價回升站穩 vwap 上方
  const recentPrices = lookbackSnaps.map((s) => s.price);
  const recentLow = recentPrices.length > 0 ? Math.min(...recentPrices) : prev.price;
  const hadPullbackNearVwap = lookbackSnaps.some(
    (s) => s.biasPct <= 0.35 || (recentLow > 0 && s.price <= recentLow * 1.002)
  );
  const notBreakingLow = price >= prev.price && price > recentLow;
  const mildVolumeIncrease =
    latestDeltaVol > 0 && (avgDeltaVol === 0 || latestDeltaVol >= avgDeltaVol * 0.8);
  const reboundedAboveVwap = price > vwap && price > prev.price;

  if (hadPullbackNearVwap && notBreakingLow && mildVolumeIncrease && reboundedAboveVwap) {
    return {
      code,
      snapshotCount: count,
      fiveMinDirection: 'bullish',
      fiveMinLabel: '5分K多頭方向成立',
      oneMinSignal: 'PULLBACK_REBOUND',
      oneMinLabel: '1分K回測止穩',
      oneMinMessage: '1分K回測止穩，可看券商1分K確認進場',
      triggeredAt: latest.taipeiTimeText,
      biasPct,
    };
  }

  return {
    code,
    snapshotCount: count,
    fiveMinDirection: 'bullish',
    fiveMinLabel: '5分K多頭方向成立',
    oneMinSignal: null,
    oneMinLabel: '等待1分K扣板機',
    oneMinMessage: null,
    triggeredAt: null,
    biasPct,
  };
}

/**
 * 輕量 Web Audio API 提示音（不需外部音檔，使用者開啟後才播放）
 */
export function playSignalChime(signalType: OneMinTriggerType): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, startOffset: number, duration: number, gainPeak: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = signalType === 'WEAKNESS_ALERT' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    if (signalType === 'WEAKNESS_ALERT') {
      // 低沉雙音警示
      playTone(440, 0, 0.16, 0.12);
      playTone(330, 0.18, 0.22, 0.12);
    } else if (signalType === 'BREAKOUT_VOLUME') {
      // 清脆上揚雙音
      playTone(660, 0, 0.12, 0.1);
      playTone(880, 0.13, 0.2, 0.12);
    } else {
      // 柔和確認雙音
      playTone(587.33, 0, 0.12, 0.1);
      playTone(783.99, 0.13, 0.18, 0.1);
    }

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 600);
  } catch {
    // 忽略瀏覽器自動播放限制錯誤
  }
}

/**
 * 嘗試發送瀏覽器桌面／系統通知（僅在支援且已授權時發送）
 */
export function sendBrowserSignalNotification(record: SignalAlertRecord): void {
  try {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') return;
    if (Notification.permission !== 'granted') return;

    const prefix = record.signalType === 'WEAKNESS_ALERT' ? '⚠ 轉弱警戒' : '🎯 當沖訊號';
    new Notification(`${prefix}｜${record.code} ${record.name}`, {
      body: `${record.message}（現價 ${record.price.toFixed(2)} / 均價 ${record.vwap.toFixed(2)}｜${record.taipeiTimeText}）`,
      tag: `sniper-${record.code}-${record.signalType}`,
    });
  } catch {
    // 行動裝置或無權限環境安全略過
  }
}

/**
 * Demo 模式專用：為模擬 Top 5 產生擬真 6 筆 10 秒快照序列，讓使用者開啟模擬即可驗證雙週期訊號
 */
export function buildDemoSnapshotMap(
  candidates: PreMarketCandidate[],
  quotes: Record<string, SniperIntradayQuote>
): SnapshotBufferMap {
  const map: SnapshotBufferMap = {};
  const baseMs = Date.now() - 60_000;

  for (const c of candidates) {
    const code = normalizeStockCode(c.code);
    const q = quotes[code];
    if (!q || !isValidPositive(q.currentPrice) || !isValidPositive(q.vwap)) continue;

    const p = q.currentPrice;
    const vwap = q.vwap;
    const vol = q.volumeLots ?? 2000;
    const high = q.high ?? p;
    const low = q.low ?? vwap;

    // 模擬 6 筆 10 秒快照：前段貼近均價回測、最後一筆溫和放量回升站穩均價上方
    const priceSteps = [
      Number((vwap * 1.004).toFixed(2)),
      Number((vwap * 1.002).toFixed(2)),
      Number((vwap * 1.001).toFixed(2)),
      Number((vwap * 1.002).toFixed(2)),
      Number(Math.min(p, vwap * 1.0025).toFixed(2)),
      p,
    ];
    const volSteps = [
      Math.max(0, vol - 180),
      Math.max(0, vol - 145),
      Math.max(0, vol - 115),
      Math.max(0, vol - 85),
      Math.max(0, vol - 55),
      vol,
    ];
    const timeLabels = ['09:09:10', '09:09:20', '09:09:30', '09:09:40', '09:09:50', '09:10:00'];

    map[code] = priceSteps.map((stepPrice, idx) => ({
      timestampMs: baseMs + idx * 10_000,
      taipeiTimeText: timeLabels[idx],
      price: stepPrice,
      vwap,
      volumeLots: volSteps[idx],
      dayHigh: high,
      dayLow: low,
      biasPct: Number((((stepPrice - vwap) / vwap) * 100).toFixed(2)),
    }));
  }

  return map;
}
