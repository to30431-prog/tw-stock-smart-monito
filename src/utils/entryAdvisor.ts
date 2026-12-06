import type { CandlePoint } from '../api/klineApi';
import { formatPrice, roundTwStockPrice } from './stockHelpers';

export interface EntrySuggestionPlan {
  id: 'aggressive' | 'balanced' | 'defensive';
  badge: string;
  title: string;
  price: number;
  diffPct: number;
  reason: string;
  accent: 'sky' | 'emerald' | 'violet';
}

export interface EntryAdvisorResult {
  latestClose: number;
  latestDate: string;
  candleCount: number;
  ma5: number | null;
  ma20: number | null;
  ma60: number | null;
  high20: number | null;
  low20: number | null;
  low60: number | null;
  plans: EntrySuggestionPlan[];
}

function calcSimpleMA(candles: CandlePoint[], period: number): number | null {
  if (candles.length < period) return null;
  const slice = candles.slice(-period);
  const sum = slice.reduce((acc, c) => acc + c.close, 0);
  return Number((sum / period).toFixed(2));
}

function calcDiffPct(target: number, latestClose: number): number {
  if (latestClose <= 0) return 0;
  return Number((((target - latestClose) / latestClose) * 100).toFixed(2));
}

export function analyzeEntrySuggestions(candles: CandlePoint[]): EntryAdvisorResult | null {
  if (candles.length < 20) return null;

  const latest = candles[candles.length - 1];
  const latestClose = latest.close;
  if (!Number.isFinite(latestClose) || latestClose <= 0) return null;

  const ma5 = calcSimpleMA(candles, 5);
  const ma20 = calcSimpleMA(candles, 20);
  const ma60 = calcSimpleMA(candles, 60);

  const last20 = candles.slice(-20);
  const high20 = Math.max(...last20.map((c) => c.high));
  const low20 = Math.min(...last20.map((c) => c.low));

  const last60 = candles.slice(-Math.min(60, candles.length));
  const low60 = Math.min(...last60.map((c) => c.low));

  // 1. ⚡ 積極順勢（回測月線 MA20）：取 MA20 與 現價 × 0.975 兩者中較低且合理的支撐價位
  const pullBack975 = latestClose * 0.975;
  let aggressiveRaw = pullBack975;
  let aggressiveReason = `現價 -2.5% 短期回檔支撐，適合多頭回測低接`;

  if (ma20 !== null) {
    // 若 MA20 位於現價下方合理範圍（不低於現價 12% 以上），取兩者較低者
    if (ma20 >= latestClose * 0.88 && ma20 <= latestClose * 1.03) {
      aggressiveRaw = Math.min(ma20, pullBack975);
      aggressiveReason =
        ma20 <= pullBack975
          ? `MA20 月線 ${formatPrice(ma20)} 附近，適合多頭回檔低接`
          : `月線 ${formatPrice(ma20)} 高於現價 -2.5%，取較安全回測價`;
    } else if (ma20 < latestClose * 0.88) {
      aggressiveRaw = pullBack975;
      aggressiveReason = `乖離較大（月線 ${formatPrice(ma20)}），取現價 -2.5% 順勢回測價`;
    } else {
      aggressiveRaw = pullBack975;
      aggressiveReason = `月線 ${formatPrice(ma20)} 位於上方，取現價 -2.5% 短線支撐`;
    }
  }
  const aggressivePrice = roundTwStockPrice(aggressiveRaw);

  // 2. 🛡️ 穩健波段（低基期 30% 位階／季線支撐）：確保低於現價約 4%～7%
  const pos30 = low20 + (high20 - low20) * 0.3;
  const bandLow = latestClose * 0.93; // -7%
  const bandHigh = latestClose * 0.96; // -4%

  const balancedCandidates: number[] = [pos30];
  if (ma60 !== null) balancedCandidates.push(ma60);

  const inBand = balancedCandidates.filter((p) => p >= bandLow && p <= bandHigh);
  let balancedRaw: number;
  if (inBand.length > 0) {
    balancedRaw = Math.min(...inBand);
  } else {
    const baseRef = Math.min(...balancedCandidates);
    balancedRaw = Math.min(bandHigh, Math.max(bandLow, baseRef));
  }
  const balancedPrice = roundTwStockPrice(balancedRaw);
  const balancedReason =
    ma60 !== null
      ? `20日 30% 位階 ${formatPrice(pos30)} / 季線 ${formatPrice(ma60)}，防止追高套牢`
      : `20日 30% 低基期位階 ${formatPrice(pos30)}，防止追高套牢`;

  // 3. 💎 深度防守（近 60 日波段低點 × 1.01）
  const low60Buffer = low60 * 1.01;
  const defensiveRaw =
    low60Buffer < latestClose ? low60Buffer : latestClose * 0.91;
  const defensivePrice = roundTwStockPrice(defensiveRaw);
  const defensiveReason =
    low60Buffer < latestClose
      ? `近 ${last60.length} 日低點 ${formatPrice(low60)} 上方 1% 緩衝，急跌抄底埋伏`
      : `現價已逼近波段低點 ${formatPrice(low60)}，保留深度防守緩衝`;

  const plans: EntrySuggestionPlan[] = [
    {
      id: 'aggressive',
      badge: '⚡ 積極順勢',
      title: '回測月線 MA20',
      price: aggressivePrice,
      diffPct: calcDiffPct(aggressivePrice, latestClose),
      reason: aggressiveReason,
      accent: 'sky',
    },
    {
      id: 'balanced',
      badge: '🛡️ 穩健波段',
      title: '低基期 30%／季線',
      price: balancedPrice,
      diffPct: calcDiffPct(balancedPrice, latestClose),
      reason: balancedReason,
      accent: 'emerald',
    },
    {
      id: 'defensive',
      badge: '💎 深度防守',
      title: '近 60 日波段低點',
      price: defensivePrice,
      diffPct: calcDiffPct(defensivePrice, latestClose),
      reason: defensiveReason,
      accent: 'violet',
    },
  ];

  return {
    latestClose,
    latestDate: latest.time,
    candleCount: candles.length,
    ma5,
    ma20,
    ma60,
    high20,
    low20,
    low60,
    plans,
  };
}
