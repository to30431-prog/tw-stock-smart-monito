import type { CandlePoint } from '../api/klineApi';
import { formatPrice, roundTwStockPrice } from './stockHelpers';

export type SignalTone = 'bullish' | 'caution' | 'danger' | 'neutral';

export interface IntradayQuoteInput {
  currentPrice?: number | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  avgPrice?: number | null;
  volumeLots?: number | null;
  tradeValue?: number | null;
  inst3dNetLots?: number | null;
  marginChangeLots?: number | null;
}

export interface TrendAnalysis {
  label: '多頭底底高' | '空頭底底低' | '收斂築底整理' | '箱型區間震盪';
  tone: SignalTone;
  h1: number;
  h2: number;
  l1: number;
  l2: number;
}

export interface CandlePatternAnalysis {
  id:
    | 'immortal_guide'
    | 'tombstone'
    | 'anchor_needle'
    | 'bullish_engulfing'
    | 'marubozu_black'
    | 'normal';
  label: string;
  tone: SignalTone;
  summary: string;
  longShadowLow: number | null;
}

export interface IntradayVwapAnalysis {
  vwap: number;
  isApprox: boolean;
  relation: 'above' | 'below_trap' | 'below';
  tone: SignalTone;
  summary: string;
  tailSessionNote: string | null;
}

export interface SmartLevels {
  defenseSupport: number;
  hardStopLoss: number;
  suggestedEntry: number;
  firstResistance: number;
}

export interface AutoChecklistItem {
  id: 'trendSupport' | 'vwapIntraday' | 'biasAndUpside';
  label: string;
  passed: boolean;
  detail: string;
}

export interface AutoChecklistResult {
  passCount: number;
  totalCount: 3;
  allPassed: boolean;
  items: AutoChecklistItem[];
  pauseReasons: string[];
}

export interface TechnicalAnalysisResult {
  currentPrice: number;
  pos20d: number;
  ma5: number | null;
  ma20: number | null;
  ma60: number | null;
  ma5BiasPct: number | null;
  upsidePct: number | null;
  isOverheated: boolean;
  overheatNote: string | null;
  isDryVolume: boolean;
  dryVolumeNote: string | null;
  chipNote: string | null;
  trend: TrendAnalysis;
  candlePattern: CandlePatternAnalysis;
  intradayVwap: IntradayVwapAnalysis;
  levels: SmartLevels;
  diagnosis: {
    dailyLine: string;
    intradayLine: string;
    actionLine: string;
  };
  checklist: AutoChecklistResult;
}

function safePositive(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

function calcMA(candles: CandlePoint[], period: number): number | null {
  if (candles.length < period) return null;
  const slice = candles.slice(-period);
  const sum = slice.reduce((acc, c) => acc + c.close, 0);
  return Number((sum / period).toFixed(2));
}

function getTaipeiMinutes(now: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return (h === 24 ? 0 : h) * 60 + m;
}

function analyzeTrend(recent20: CandlePoint[]): TrendAnalysis {
  const mid = Math.max(1, Math.floor(recent20.length / 2));
  const firstHalf = recent20.slice(0, mid);
  const secondHalf = recent20.slice(mid);

  const h1 = Math.max(...firstHalf.map((c) => c.high));
  const l1 = Math.min(...firstHalf.map((c) => c.low));
  const h2 = Math.max(...secondHalf.map((c) => c.high));
  const l2 = Math.min(...secondHalf.map((c) => c.low));

  if (h2 > h1 && l2 > l1) {
    return { label: '多頭底底高', tone: 'bullish', h1, h2, l1, l2 };
  }
  if (h2 < h1 && l2 < l1) {
    return { label: '空頭底底低', tone: 'danger', h1, h2, l1, l2 };
  }

  const range1 = Math.max(0.01, h1 - l1);
  const range2 = Math.max(0.01, h2 - l2);
  if (range2 < range1 * 0.8 && l2 >= l1 * 0.985) {
    return { label: '收斂築底整理', tone: 'caution', h1, h2, l1, l2 };
  }
  return { label: '箱型區間震盪', tone: 'caution', h1, h2, l1, l2 };
}

function analyzeCandlePattern(
  cur: { open: number; high: number; low: number; close: number; volume: number },
  prev: CandlePoint | null,
  pos20d: number
): CandlePatternAnalysis {
  const range = Math.max(0.0001, cur.high - cur.low);
  const body = Math.abs(cur.close - cur.open);
  const upperShadow = Math.max(0, cur.high - Math.max(cur.open, cur.close));
  const lowerShadow = Math.max(0, Math.min(cur.open, cur.close) - cur.low);
  const isRed = cur.close > cur.open;
  const isBlack = cur.close < cur.open;

  // 1. 高檔墓碑線（避雷針）
  if (
    pos20d >= 70 &&
    upperShadow / range >= 0.65 &&
    lowerShadow / range <= 0.15 &&
    (body / range <= 0.25 || cur.close <= cur.open)
  ) {
    return {
      id: 'tombstone',
      label: '高檔墓碑線',
      tone: 'danger',
      summary: '早盤衝高觸及壓力區遭沉重賣壓灌殺，短線慎防反轉拉回，切勿追高',
      longShadowLow: null,
    };
  }

  // 2. 光腳實體長黑 K
  if (isBlack && lowerShadow / range <= 0.1 && body / range >= 0.7) {
    return {
      id: 'marubozu_black',
      label: '光腳長黑 K',
      tone: 'danger',
      summary: '賣壓沉重且尾盤無承接力道，短線仍在尋求支撐，嚴禁徒手接刀',
      longShadowLow: null,
    };
  }

  // 3. 一紅吃一黑（多頭吞噬）
  if (
    prev &&
    prev.close < prev.open &&
    isRed &&
    cur.open <= prev.close * 1.005 &&
    cur.close >= prev.open
  ) {
    return {
      id: 'bullish_engulfing',
      label: '一紅吃一黑',
      tone: 'bullish',
      summary: '買盤一口氣收復前日跌幅，短線氣勢轉由多方掌控',
      longShadowLow: null,
    };
  }

  // 4. 定海神針（下影線承接）
  if (
    pos20d <= 45 &&
    lowerShadow / range >= 0.55 &&
    lowerShadow >= Math.max(body * 1.8, range * 0.1)
  ) {
    return {
      id: 'anchor_needle',
      label: '定海神針',
      tone: 'bullish',
      summary: '低檔探底見買盤拉抬承接，需觀察連續 2～3 日不破此下影線低點才算確認止跌',
      longShadowLow: cur.low,
    };
  }

  // 5. 仙人指路（主力試盤）
  if (
    pos20d <= 65 &&
    isRed &&
    upperShadow >= Math.max(body * 1.8, range * 0.1) &&
    lowerShadow / range <= 0.18 &&
    (!prev || cur.volume > prev.volume)
  ) {
    return {
      id: 'immortal_guide',
      label: '仙人指路',
      tone: 'bullish',
      summary: '主力放量向上測試套牢賣壓後拉回，若能站穩上影線一半偏多看待',
      longShadowLow: null,
    };
  }

  return {
    id: 'normal',
    label: '常態 K 線',
    tone: 'neutral',
    summary: '單根 K 棒未出現極端反轉型態，依波段支撐與均線節奏觀察',
    longShadowLow: null,
  };
}

function findFirstResistance(recent20: CandlePoint[], currentPrice: number): number {
  const high20 = Math.max(...recent20.map((c) => c.high));

  // 搜尋近期向下跳空缺口壓力（前日低點高於隔日高點，且位於現價之上）
  let nearestGapTop: number | null = null;
  for (let i = recent20.length - 1; i >= 1; i -= 1) {
    const prev = recent20[i - 1];
    const cur = recent20[i];
    if (cur.high < prev.low * 0.995 && prev.low > currentPrice) {
      if (nearestGapTop === null || prev.low < nearestGapTop) {
        nearestGapTop = prev.low;
      }
    }
  }

  const ref = nearestGapTop !== null ? Math.min(high20, nearestGapTop) : high20;
  return roundTwStockPrice(Math.max(ref, currentPrice));
}

export function analyzeTechnical(
  candles: CandlePoint[],
  intraday?: IntradayQuoteInput,
  now: Date = new Date()
): TechnicalAnalysisResult | null {
  if (!candles || candles.length < 5) return null;

  const recent20 = candles.slice(-Math.min(20, candles.length));
  const latestBar = candles[candles.length - 1];
  const prevBar = candles.length >= 2 ? candles[candles.length - 2] : null;

  const currentPrice = safePositive(intraday?.currentPrice) ?? latestBar.close;
  const curOpen = safePositive(intraday?.open) ?? latestBar.open;
  const curHigh = Math.max(safePositive(intraday?.high) ?? latestBar.high, currentPrice);
  const curLow = Math.min(safePositive(intraday?.low) ?? latestBar.low, currentPrice);
  // Yahoo Finance volume 為股數，富果 volumeLots 為張數（1 張 = 1000 股）
  const curVolShares =
    safePositive(intraday?.volumeLots) !== null
      ? (intraday!.volumeLots as number) * 1000
      : latestBar.volume;

  const high20 = Math.max(...recent20.map((c) => c.high), curHigh);
  const low20 = Math.min(...recent20.map((c) => c.low), curLow);
  const pos20d =
    high20 > low20
      ? Number((((currentPrice - low20) / (high20 - low20)) * 100).toFixed(1))
      : 50;

  const ma5 = calcMA(candles, 5);
  const ma20 = calcMA(candles, 20);
  const ma60 = calcMA(candles, 60);

  // 1. 波段趨勢結構
  const trend = analyzeTrend(recent20);

  // 2. 單根特殊 K 棒型態
  const candlePattern = analyzeCandlePattern(
    { open: curOpen, high: curHigh, low: curLow, close: currentPrice, volume: curVolShares },
    prevBar,
    pos20d
  );

  // 3. 盤中江波圖（VWAP）
  let vwap: number;
  let isApprox = false;
  const directAvg = safePositive(intraday?.avgPrice);
  const tradeVal = safePositive(intraday?.tradeValue);
  const volLots = safePositive(intraday?.volumeLots);

  if (directAvg !== null) {
    vwap = Number(directAvg.toFixed(2));
  } else if (tradeVal !== null && volLots !== null) {
    vwap = Number((tradeVal / (volLots * 1000)).toFixed(2));
  } else {
    vwap = Number(((curHigh + curLow + currentPrice) / 3).toFixed(2));
    isApprox = true;
  }

  let vwapRelation: IntradayVwapAnalysis['relation'] = 'above';
  let vwapTone: SignalTone = 'bullish';
  let vwapSummary = '站穩均價線之上，分時結構偏多';

  if (currentPrice < vwap) {
    if (curOpen > vwap * 1.002) {
      vwapRelation = 'below_trap';
      vwapTone = 'danger';
      vwapSummary = '開高走低跌破均價線，屬誘多出貨盤，切勿追高';
    } else {
      vwapRelation = 'below';
      vwapTone = 'caution';
      vwapSummary = '現價落於均價線之下，短線買盤偏弱宜先觀望';
    }
  }

  // 13:00 後尾盤量價表態偵測（台北時間 13:00–13:35）
  const taipeiMins = getTaipeiMinutes(now);
  let tailSessionNote: string | null = null;
  if (taipeiMins >= 13 * 60 && taipeiMins <= 13 * 60 + 35) {
    tailSessionNote =
      currentPrice >= vwap && currentPrice >= curOpen
        ? '13:00 後尾盤買盤表態站穩均價'
        : '13:00 後尾盤承接偏弱，慎防最後一盤壓低';
  }

  const intradayVwap: IntradayVwapAnalysis = {
    vwap,
    isApprox,
    relation: vwapRelation,
    tone: vwapTone,
    summary: tailSessionNote ? `${vwapSummary}；${tailSessionNote}` : vwapSummary,
    tailSessionNote,
  };

  // 4. 乖離率過熱煞車、窒息量與籌碼檢核
  const ma5BiasPct =
    ma5 !== null && ma5 > 0 ? Number((((currentPrice - ma5) / ma5) * 100).toFixed(2)) : null;

  const firstResistance = findFirstResistance(recent20, currentPrice);
  const upsidePct =
    currentPrice > 0
      ? Number((((firstResistance - currentPrice) / currentPrice) * 100).toFixed(2))
      : null;

  const isOverheated =
    (ma5BiasPct !== null && ma5BiasPct > 7) || (upsidePct !== null && upsidePct < 4);
  const overheatNote = isOverheated ? '短線過熱／肉少風險高，等拉回再看' : null;

  // 窒息量偵測：回測支撐且當日量縮至 5 日均量 50% 以下
  const prev5 = candles.slice(-Math.min(6, candles.length), -1);
  const avgVol5 =
    prev5.length > 0 ? prev5.reduce((acc, c) => acc + c.volume, 0) / prev5.length : 0;
  const isDryVolume = pos20d <= 45 && avgVol5 > 0 && curVolShares > 0 && curVolShares <= avgVol5 * 0.5;
  const dryVolumeNote = isDryVolume ? '量縮賣壓竭盡，進入低風險觀察點' : null;

  // 法人與融資比對
  const inst = intraday?.inst3dNetLots ?? null;
  const margin = intraday?.marginChangeLots ?? null;
  let chipNote: string | null = null;
  if (inst !== null && margin !== null) {
    if (inst > 0 && margin < 0) {
      chipNote = '法人買超＋融資減少（籌碼安定）';
    } else if (inst < 0 && margin > 0) {
      chipNote = '法人賣超＋融資大增（散戶搶短籌碼凌亂）';
    }
  } else if (inst !== null) {
    if (inst >= 500) chipNote = `法人偏多買超 (+${Math.round(inst).toLocaleString('zh-TW')}張)`;
    else if (inst <= -500)
      chipNote = `法人調節賣超 (${Math.round(inst).toLocaleString('zh-TW')}張)`;
  }

  // 5. 智能點位自動計算
  const defenseSupportRaw = candlePattern.longShadowLow ?? low20;
  const defenseSupport = roundTwStockPrice(defenseSupportRaw);
  const hardStopLoss = roundTwStockPrice(defenseSupport * 0.985);

  const entryCandidates: number[] = [];
  if (vwap > 0 && vwap <= currentPrice * 1.01) entryCandidates.push(vwap);
  if (ma5 !== null && ma5 > 0 && ma5 <= currentPrice * 1.01) entryCandidates.push(ma5);
  const suggestedEntryRaw =
    entryCandidates.length > 0 ? Math.min(...entryCandidates) : currentPrice * 0.975;
  const suggestedEntry = roundTwStockPrice(suggestedEntryRaw);

  const levels: SmartLevels = {
    defenseSupport,
    hardStopLoss,
    suggestedEntry,
    firstResistance,
  };

  // 6. 防衝動 3 題檢查表自動化判定
  const trendAndSupportPassed =
    trend.label !== '空頭底底低' &&
    candlePattern.tone !== 'danger' &&
    currentPrice >= defenseSupport * 0.995;

  const vwapPassed = intradayVwap.relation === 'above';

  const biasPassed = ma5BiasPct === null || ma5BiasPct <= 7;
  const upsidePassed = upsidePct === null || upsidePct >= 4;
  const biasAndUpsidePassed = biasPassed && upsidePassed;

  const checklistItems: AutoChecklistItem[] = [
    {
      id: 'trendSupport',
      label: '1. 趨勢與支撐結構健康（非空頭走弱／無長黑墓碑）',
      passed: trendAndSupportPassed,
      detail: trendAndSupportPassed
        ? `${trend.label}，守住支撐 ${formatPrice(defenseSupport)}`
        : `${trend.label}｜${candlePattern.label}，結構偏弱暫勿承接`,
    },
    {
      id: 'vwapIntraday',
      label: '2. 盤中江波 VWAP 分時偏多（站穩均價線之上）',
      passed: vwapPassed,
      detail: vwapPassed
        ? `現價站穩均價 ${formatPrice(vwap)} 之上`
        : `現價低於均價 ${formatPrice(vwap)}，分時偏弱`,
    },
    {
      id: 'biasAndUpside',
      label: '3. 乖離 <= +7% 且距壓力上檔空間 >= 4%',
      passed: biasAndUpsidePassed,
      detail: biasAndUpsidePassed
        ? `MA5 乖離 ${ma5BiasPct !== null ? `${ma5BiasPct > 0 ? '+' : ''}${ma5BiasPct}%` : '—'}｜上檔空間 ${upsidePct !== null ? `+${upsidePct}%` : '—'}`
        : `短線過熱或肉少（乖離 ${ma5BiasPct !== null ? `${ma5BiasPct > 0 ? '+' : ''}${ma5BiasPct}%` : '—'}｜空間 ${upsidePct !== null ? `${upsidePct}%` : '—'}）`,
    },
  ];

  const passCount = checklistItems.filter((i) => i.passed).length;
  const pauseReasons = checklistItems.filter((i) => !i.passed).map((i) => i.detail);

  // 7. 三段式白話診斷
  const actionParts: string[] = [];
  if (overheatNote) actionParts.push(overheatNote);
  if (dryVolumeNote) actionParts.push(dryVolumeNote);
  if (chipNote) actionParts.push(chipNote);
  if (actionParts.length === 0) {
    actionParts.push(
      passCount === 3
        ? `條件齊備，可沿觀察價 ${formatPrice(suggestedEntry)} 分批佈局，嚴守硬停損 ${formatPrice(hardStopLoss)}`
        : `目前僅達 ${passCount}/3 綠燈，建議耐心等待拉回觀察價 ${formatPrice(suggestedEntry)} 再評估`
    );
  } else {
    actionParts.push(
      `參考觀察價 ${formatPrice(suggestedEntry)}｜硬停損 ${formatPrice(hardStopLoss)}`
    );
  }

  return {
    currentPrice,
    pos20d,
    ma5,
    ma20,
    ma60,
    ma5BiasPct,
    upsidePct,
    isOverheated,
    overheatNote,
    isDryVolume,
    dryVolumeNote,
    chipNote,
    trend,
    candlePattern,
    intradayVwap,
    levels,
    diagnosis: {
      dailyLine: `日線【${trend.label}｜${candlePattern.label}】：${candlePattern.summary}`,
      intradayLine: `盤中江波：${isApprox ? '約略' : ''}均價 ${formatPrice(vwap)}，${intradayVwap.summary}`,
      actionLine: `操作建議：${actionParts.join('；')}`,
    },
    checklist: {
      passCount,
      totalCount: 3,
      allPassed: passCount === 3,
      items: checklistItems,
      pauseReasons,
    },
  };
}
