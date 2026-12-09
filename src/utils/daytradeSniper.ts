import type { FugleQuoteEntry } from '../api/fugleApi';
import type { MarketType } from '../types';
import { normalizeStockCode, roundTwStockPrice } from './stockHelpers';

export const DEFAULT_SNIPER_GAS_URL =
  'https://script.google.com/macros/s/AKfycbzReGAPKzp84dIrMKyo3LbiCil7r5za5BnEl6ZbaIzxtkimj5qjsuVgwzCb1lm-e-Nkdw/exec';

export const DEFAULT_FEE_DISCOUNT = 0.28; // 2.8 折 (0.1425% * 0.28)
export const STANDARD_FEE_RATE = 0.001425;
export const DAYTRADE_TAX_RATE = 0.0015; // 當沖證交稅減半 0.15%

export const STORAGE_KEY_SNIPER_SETTINGS = 'tw_stock_daytrade_sniper_settings_v1';
export const STORAGE_KEY_SNIPER_DISCIPLINE = 'tw_stock_daytrade_sniper_discipline_v1';

export interface SniperSettings {
  gasUrl: string;
  feeDiscount: number;
}

export interface PreMarketCandidate {
  rank: number;
  market: MarketType;
  code: string;
  name: string;
  preScore: number;
  prevClose: number;
  prevHigh: number;
  prevLow: number;
  dayChangePct: number;
  amountBillion: number;
  volRatio: number;
}

export interface PreMarketGasResponse {
  status: string;
  scanTime: string;
  data: PreMarketCandidate[];
}

export interface SniperIntradayQuote {
  code: string;
  open: number | null;
  currentPrice: number | null;
  high: number | null;
  low: number | null;
  vwap: number | null;
  isApproxVwap: boolean;
  volumeLots: number | null;
  changePct: number | null;
  prevClose: number | null;
}

export type SniperScenarioId = 'A' | 'B';

export interface SniperRiskCalc {
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  riskPerShare: number;
  rewardPerShare: number;
  riskRewardRatio: number;
  buyFeeNtd: number;
  sellFeeNtd: number;
  taxNtd: number;
  totalFeeTaxNtd: number;
  priceLossNtd: number;
  maxLossNtd: number;
  estNetProfitNtd: number;
}

export type SniperVerdictStatus =
  | 'winner'
  | 'runner_up'
  | 'eliminated'
  | 'waiting_quote';

export interface EvaluatedSniperCandidate {
  candidate: PreMarketCandidate;
  quote: SniperIntradayQuote | null;
  status: SniperVerdictStatus;
  badgeText: string;
  reason: string;
  biasPct: number | null;
  scenarioId: SniperScenarioId | null;
  scenarioName: string | null;
  bonusScore: number;
  totalScore: number;
  entryRange: { low: number; high: number } | null;
  riskCalc: SniperRiskCalc | null;
}

export interface SniperDecisionResult {
  winner: EvaluatedSniperCandidate | null;
  evaluated: EvaluatedSniperCandidate[];
  hasQuotes: boolean;
}

export type TacticalPhaseId = 'pre_market' | 'turbulence' | 'golden' | 'locked';

export interface TacticalClockState {
  phase: TacticalPhaseId;
  taipeiTimeText: string;
  taipeiDateKey: string;
  title: string;
  subtitle: string;
  countdownSeconds: number | null;
  countdownText: string | null;
}

export interface DisciplineState {
  dateKey: string;
  tradesCount: number;
  consecutiveLosses: number;
  winsCount: number;
  lossesCount: number;
}

function toFiniteNumber(val: unknown, fallback = 0): number {
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}

function normalizeMarket(raw: unknown): MarketType {
  const text = String(raw ?? '').trim().toUpperCase();
  if (text === 'OTC' || text === 'TPEX' || text === 'TWO' || text === '上櫃') {
    return 'OTC';
  }
  return 'TSE';
}

export function getTaipeiDateKey(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);

  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function getTacticalClockState(now: Date = new Date()): TacticalClockState {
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
  const taipeiTimeText = `${pad(hour)}:${pad(minute)}:${pad(second)}`;
  const taipeiDateKey = getTaipeiDateKey(now);

  const totalSec = hour * 3600 + minute * 60 + second;
  const t0830 = 8 * 3600 + 30 * 60;
  const t0900 = 9 * 3600;
  const t0905 = 9 * 3600 + 5 * 60;
  const t1015 = 10 * 3600 + 15 * 60;

  if (totalSec >= t0830 && totalSec < t0900) {
    return {
      phase: 'pre_market',
      taipeiTimeText,
      taipeiDateKey,
      title: '盤前準備｜等待開盤',
      subtitle: '確認盤前 Top 3 名單與昨日高低點，09:00 開盤後過濾前 5 分鐘亂流',
      countdownSeconds: t0900 - totalSec,
      countdownText: formatCountdown(t0900 - totalSec),
    };
  }

  if (totalSec >= t0900 && totalSec < t0905) {
    const remaining = t0905 - totalSec;
    return {
      phase: 'turbulence',
      taipeiTimeText,
      taipeiDateKey,
      title: '早盤亂流過濾中｜09:05 鎖定訊號',
      subtitle: '開盤前 5 分鐘多空洗盤劇烈，嚴禁提早追單，靜待 09:05 均價成形',
      countdownSeconds: remaining,
      countdownText: formatCountdown(remaining),
    };
  }

  if (totalSec >= t0905 && totalSec <= t1015) {
    return {
      phase: 'golden',
      taipeiTimeText,
      taipeiDateKey,
      title: '黃金出手時段',
      subtitle: '09:05–10:15 嚴格執行單一鎖定與硬性停損，達標出手、未達標空手',
      countdownSeconds: t1015 - totalSec,
      countdownText: formatCountdown(t1015 - totalSec),
    };
  }

  return {
    phase: 'locked',
    taipeiTimeText,
    taipeiDateKey,
    title: '黃金時段結束｜強制收工鎖定',
    subtitle: '10:15 後量能遞減、假突破增加，系統建議停止開新倉以守住戰果',
    countdownSeconds: null,
    countdownText: null,
  };
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function loadSniperSettings(): SniperSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_SNIPER_SETTINGS);
    if (!raw) {
      return {
        gasUrl: DEFAULT_SNIPER_GAS_URL,
        feeDiscount: DEFAULT_FEE_DISCOUNT,
      };
    }
    const parsed = JSON.parse(raw) as Partial<SniperSettings>;
    const gasUrl =
      typeof parsed.gasUrl === 'string' && parsed.gasUrl.trim()
        ? parsed.gasUrl.trim()
        : DEFAULT_SNIPER_GAS_URL;
    const feeDiscount =
      typeof parsed.feeDiscount === 'number' &&
      Number.isFinite(parsed.feeDiscount) &&
      parsed.feeDiscount > 0 &&
      parsed.feeDiscount <= 1
        ? parsed.feeDiscount
        : DEFAULT_FEE_DISCOUNT;
    return { gasUrl, feeDiscount };
  } catch {
    return {
      gasUrl: DEFAULT_SNIPER_GAS_URL,
      feeDiscount: DEFAULT_FEE_DISCOUNT,
    };
  }
}

export function saveSniperSettings(settings: SniperSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY_SNIPER_SETTINGS, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export function loadDisciplineState(now: Date = new Date()): DisciplineState {
  const today = getTaipeiDateKey(now);
  const empty: DisciplineState = {
    dateKey: today,
    tradesCount: 0,
    consecutiveLosses: 0,
    winsCount: 0,
    lossesCount: 0,
  };

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_SNIPER_DISCIPLINE);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<DisciplineState>;
    if (parsed.dateKey !== today) {
      // 跨日自動歸零
      window.localStorage.setItem(STORAGE_KEY_SNIPER_DISCIPLINE, JSON.stringify(empty));
      return empty;
    }
    return {
      dateKey: today,
      tradesCount: Math.max(0, Math.floor(toFiniteNumber(parsed.tradesCount, 0))),
      consecutiveLosses: Math.max(0, Math.floor(toFiniteNumber(parsed.consecutiveLosses, 0))),
      winsCount: Math.max(0, Math.floor(toFiniteNumber(parsed.winsCount, 0))),
      lossesCount: Math.max(0, Math.floor(toFiniteNumber(parsed.lossesCount, 0))),
    };
  } catch {
    return empty;
  }
}

export function saveDisciplineState(state: DisciplineState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY_SNIPER_DISCIPLINE, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export async function fetchPreMarketTop3(
  gasUrl: string,
  timeoutMs = 12000
): Promise<PreMarketGasResponse> {
  const trimmed = gasUrl.trim();
  if (!trimmed) {
    throw new Error('請先設定盤前 Top 3 GAS API 網址');
  }

  const sep = trimmed.includes('?') ? '&' : '?';
  const requestUrl = `${trimmed}${sep}t=${Date.now()}`;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(requestUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`GAS 回應異常 (HTTP ${res.status})`);
    }

    const raw = (await res.json()) as {
      status?: string;
      scanTime?: string;
      data?: Array<Record<string, unknown>>;
      message?: string;
    };

    if (!raw || (raw.status && raw.status !== 'ok')) {
      throw new Error(raw?.message || 'GAS 回傳狀態非 ok');
    }

    const rows = Array.isArray(raw.data) ? raw.data : [];
    const normalized: PreMarketCandidate[] = rows.slice(0, 3).map((item, idx) => ({
      rank: Math.max(1, Math.floor(toFiniteNumber(item.rank, idx + 1))),
      market: normalizeMarket(item.market),
      code: normalizeStockCode(item.code),
      name: String(item.name ?? '').trim() || normalizeStockCode(item.code),
      preScore: toFiniteNumber(item.preScore, 0),
      prevClose: toFiniteNumber(item.prevClose, 0),
      prevHigh: toFiniteNumber(item.prevHigh, 0),
      prevLow: toFiniteNumber(item.prevLow, 0),
      dayChangePct: toFiniteNumber(item.dayChangePct, 0),
      amountBillion: toFiniteNumber(item.amountBillion, 0),
      volRatio: toFiniteNumber(item.volRatio, 0),
    }));

    return {
      status: raw.status || 'ok',
      scanTime: String(raw.scanTime ?? ''),
      data: normalized,
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchSniperFugleQuotes(
  candidates: PreMarketCandidate[],
  timeoutMs = 8000
): Promise<{ configured: boolean; quotes: Record<string, SniperIntradayQuote> }> {
  if (candidates.length === 0) {
    return { configured: true, quotes: {} };
  }

  const symbolsParam = candidates
    .map((c) => `${c.market}:${normalizeStockCode(c.code)}`)
    .join(',');

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(
      `/api/quotes?symbols=${encodeURIComponent(symbolsParam)}&_t=${Date.now()}`,
      {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      }
    );

    if (!res.ok) {
      throw new Error(`Fugle 即時報價代理錯誤 (HTTP ${res.status})`);
    }

    const payload = (await res.json()) as {
      configured?: boolean;
      quotes?: Record<string, FugleQuoteEntry>;
    };

    if (!payload || !payload.configured || !payload.quotes) {
      return { configured: false, quotes: {} };
    }

    const quotes: Record<string, SniperIntradayQuote> = {};
    for (const c of candidates) {
      const code = normalizeStockCode(c.code);
      const q = payload.quotes[code];
      if (!q) continue;

      const currentPrice =
        typeof q.price === 'number' && Number.isFinite(q.price) && q.price > 0 ? q.price : null;
      const open =
        typeof q.open === 'number' && Number.isFinite(q.open) && q.open > 0 ? q.open : null;
      const high =
        typeof q.high === 'number' && Number.isFinite(q.high) && q.high > 0 ? q.high : null;
      const low =
        typeof q.low === 'number' && Number.isFinite(q.low) && q.low > 0 ? q.low : null;

      let vwap: number | null =
        typeof q.avgPrice === 'number' && Number.isFinite(q.avgPrice) && q.avgPrice > 0
          ? q.avgPrice
          : null;
      let isApproxVwap = false;

      if (vwap === null && high !== null && low !== null && currentPrice !== null) {
        vwap = Number(((high + low + currentPrice) / 3).toFixed(2));
        isApproxVwap = true;
      }

      quotes[code] = {
        code,
        open,
        currentPrice,
        high,
        low,
        vwap,
        isApproxVwap,
        volumeLots:
          typeof q.volumeLots === 'number' && Number.isFinite(q.volumeLots) ? q.volumeLots : null,
        changePct:
          typeof q.changePct === 'number' && Number.isFinite(q.changePct) ? q.changePct : null,
        prevClose:
          typeof q.prevClose === 'number' && Number.isFinite(q.prevClose) && q.prevClose > 0
            ? q.prevClose
            : null,
      };
    }

    return { configured: true, quotes };
  } finally {
    window.clearTimeout(timer);
  }
}

export function calculateDaytradeRisk(
  entryPrice: number,
  stopLoss: number,
  feeDiscount: number = DEFAULT_FEE_DISCOUNT
): SniperRiskCalc {
  const safeEntry = roundTwStockPrice(entryPrice);
  const safeStop = roundTwStockPrice(stopLoss);
  const riskPerShare = Math.max(0, Number((safeEntry - safeStop).toFixed(2)));
  const rawTakeProfit = safeEntry + riskPerShare * 1.8;
  const takeProfit = roundTwStockPrice(rawTakeProfit);
  const rewardPerShare = Math.max(0, Number((takeProfit - safeEntry).toFixed(2)));

  const buyAmount = safeEntry * 1000;
  const stopSellAmount = safeStop * 1000;
  const tpSellAmount = takeProfit * 1000;

  const buyFeeNtd = Math.round(buyAmount * STANDARD_FEE_RATE * feeDiscount);
  const sellFeeNtd = Math.round(stopSellAmount * STANDARD_FEE_RATE * feeDiscount);
  const taxNtd = Math.round(stopSellAmount * DAYTRADE_TAX_RATE);
  const totalFeeTaxNtd = buyFeeNtd + sellFeeNtd + taxNtd;

  const priceLossNtd = Math.round(riskPerShare * 1000);
  const maxLossNtd = priceLossNtd + totalFeeTaxNtd;

  const tpSellFeeNtd = Math.round(tpSellAmount * STANDARD_FEE_RATE * feeDiscount);
  const tpTaxNtd = Math.round(tpSellAmount * DAYTRADE_TAX_RATE);
  const estNetProfitNtd = Math.round(rewardPerShare * 1000) - (buyFeeNtd + tpSellFeeNtd + tpTaxNtd);

  return {
    entryPrice: safeEntry,
    stopLoss: safeStop,
    takeProfit,
    riskPerShare,
    rewardPerShare,
    riskRewardRatio: riskPerShare > 0 ? Number((rewardPerShare / riskPerShare).toFixed(2)) : 1.8,
    buyFeeNtd,
    sellFeeNtd,
    taxNtd,
    totalFeeTaxNtd,
    priceLossNtd,
    maxLossNtd,
    estNetProfitNtd,
  };
}

/**
 * 09:05 單一標的決策演算法：
 * 1. 紅燈淘汰：跌破均價轉弱 / 乖離 > 2.2% 禁止追高
 * 2. 兩大高勝率進場劇本：
 *    - 劇本 A（開低洗盤翻紅＋站穩昨收）：open < prevClose && currentPrice > prevClose && currentPrice >= vwap，停損 = Math.min(prevClose, vwap)，加分 +20
 *    - 劇本 B（開高強勢守穩均價線）：open >= prevClose && low >= open * 0.995 && bias <= 1.2%，停損 = vwap，加分 +15
 * 3. 依 preScore + 劇本加分 排序，只鎖定最高分第 1 名；若皆未通過則回傳 winner = null（今日空手觀望）
 */
export function evaluateTop3Candidates(
  candidates: PreMarketCandidate[],
  quotesMap: Record<string, SniperIntradayQuote>,
  feeDiscount: number = DEFAULT_FEE_DISCOUNT
): SniperDecisionResult {
  let hasQuotes = false;

  const prelim: EvaluatedSniperCandidate[] = candidates.slice(0, 3).map((candidate) => {
    const code = normalizeStockCode(candidate.code);
    const quote = quotesMap[code] ?? null;

    if (
      !quote ||
      quote.currentPrice === null ||
      quote.open === null ||
      quote.low === null ||
      quote.vwap === null ||
      quote.vwap <= 0
    ) {
      return {
        candidate,
        quote,
        status: 'waiting_quote',
        badgeText: '⏳ 等待即時報價',
        reason: '尚未取得完整開盤／現價／日內均價數據',
        biasPct: null,
        scenarioId: null,
        scenarioName: null,
        bonusScore: 0,
        totalScore: candidate.preScore,
        entryRange: null,
        riskCalc: null,
      };
    }

    hasQuotes = true;
    const { currentPrice, open, low, vwap } = quote;
    const prevClose = candidate.prevClose > 0 ? candidate.prevClose : (quote.prevClose ?? open);
    const bias = (currentPrice - vwap) / vwap;
    const biasPct = Number((bias * 100).toFixed(2));

    // 1. 紅燈淘汰
    if (currentPrice < vwap) {
      return {
        candidate,
        quote,
        status: 'eliminated',
        badgeText: '❌ 跌破均價淘汰',
        reason: `跌破均價轉弱（現價 ${currentPrice} < 均價 ${vwap}）`,
        biasPct,
        scenarioId: null,
        scenarioName: null,
        bonusScore: 0,
        totalScore: candidate.preScore,
        entryRange: null,
        riskCalc: null,
      };
    }

    if (bias > 0.022) {
      return {
        candidate,
        quote,
        status: 'eliminated',
        badgeText: '❌ 乖離過大',
        reason: `乖離過大禁止追高（均價乖離 +${biasPct.toFixed(2)}% > 2.2%）`,
        biasPct,
        scenarioId: null,
        scenarioName: null,
        bonusScore: 0,
        totalScore: candidate.preScore,
        entryRange: null,
        riskCalc: null,
      };
    }

    // 2. 兩大高勝率進場劇本
    let scenarioId: SniperScenarioId | null = null;
    let scenarioName: string | null = null;
    let stopLoss = 0;
    let bonusScore = 0;

    // 劇本 A：開低洗盤翻紅＋站穩昨收
    if (open < prevClose && currentPrice > prevClose && currentPrice >= vwap) {
      scenarioId = 'A';
      scenarioName = '劇本 A｜開低洗盤翻紅＋站穩昨收';
      stopLoss = Math.min(prevClose, vwap);
      bonusScore = 20;
    }
    // 劇本 B：開高強勢守穩均價線
    else if (open >= prevClose && low >= open * 0.995 && bias <= 0.012) {
      scenarioId = 'B';
      scenarioName = '劇本 B｜開高強勢守穩均價線';
      stopLoss = vwap;
      bonusScore = 15;
    }

    if (!scenarioId || !scenarioName) {
      const detail =
        open < prevClose
          ? `開低尚未翻紅站上昨收 ${prevClose}`
          : low < open * 0.995
            ? `開高回測跌破開盤保護線（最低 ${low} < ${roundTwStockPrice(open * 0.995)}）`
            : `開高均價乖離 +${biasPct.toFixed(2)}% 超過劇本 B 上限 1.2%`;
      return {
        candidate,
        quote,
        status: 'eliminated',
        badgeText: '❌ 未符合劇本',
        reason: detail,
        biasPct,
        scenarioId: null,
        scenarioName: null,
        bonusScore: 0,
        totalScore: candidate.preScore,
        entryRange: null,
        riskCalc: null,
      };
    }

    const totalScore = Number((candidate.preScore + bonusScore).toFixed(1));
    const riskCalc = calculateDaytradeRisk(currentPrice, stopLoss, feeDiscount);
    const entryLow = roundTwStockPrice(Math.max(stopLoss, Math.min(currentPrice, vwap * 1.003)));
    const entryHigh = roundTwStockPrice(Math.min(vwap * 1.02, currentPrice * 1.003));

    return {
      candidate,
      quote,
      status: 'runner_up',
      badgeText: '⏸️ 備選（分數次之）',
      reason: `符合${scenarioName}（總分 ${totalScore}）`,
      biasPct,
      scenarioId,
      scenarioName,
      bonusScore,
      totalScore,
      entryRange: {
        low: Math.min(entryLow, riskCalc.entryPrice),
        high: Math.max(entryHigh, riskCalc.entryPrice),
      },
      riskCalc,
    };
  });

  // 3. 選出總分最高第 1 名作為唯一鎖定標的
  const qualified = prelim
    .filter((item) => item.status === 'runner_up' && item.riskCalc && item.riskCalc.riskPerShare > 0)
    .sort((a, b) => {
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      return a.candidate.rank - b.candidate.rank;
    });

  let winner: EvaluatedSniperCandidate | null = null;
  if (qualified.length > 0) {
    const bestCode = qualified[0].candidate.code;
    for (const item of prelim) {
      if (item.candidate.code === bestCode) {
        item.status = 'winner';
        item.badgeText = '✅ 勝出鎖定';
        winner = item;
        break;
      }
    }
  }

  return {
    winner,
    evaluated: prelim,
    hasQuotes,
  };
}

/**
 * 模擬 09:05 測試模式 (Demo Mode) 擬真資料：
 * - 第 1 名：開低洗盤翻紅達標（劇本 A 勝出鎖定）
 * - 第 2 名：開高急拉乖離過大（> 2.2% 紅燈淘汰）
 * - 第 3 名：跌破日內均價轉弱（紅燈淘汰）
 */
export function getDemoSniperData(): {
  scanTime: string;
  candidates: PreMarketCandidate[];
  quotes: Record<string, SniperIntradayQuote>;
} {
  const candidates: PreMarketCandidate[] = [
    {
      rank: 1,
      market: 'TSE',
      code: '2382',
      name: '廣達',
      preScore: 86,
      prevClose: 286.0,
      prevHigh: 290.5,
      prevLow: 281.0,
      dayChangePct: 2.14,
      amountBillion: 84.6,
      volRatio: 2.35,
    },
    {
      rank: 2,
      market: 'TSE',
      code: '3231',
      name: '緯創',
      preScore: 84,
      prevClose: 112.5,
      prevHigh: 114.0,
      prevLow: 110.0,
      dayChangePct: 1.81,
      amountBillion: 52.3,
      volRatio: 2.12,
    },
    {
      rank: 3,
      market: 'OTC',
      code: '3324',
      name: '雙鴻',
      preScore: 81,
      prevClose: 682.0,
      prevHigh: 695.0,
      prevLow: 670.0,
      dayChangePct: 1.49,
      amountBillion: 38.9,
      volRatio: 1.94,
    },
  ];

  const quotes: Record<string, SniperIntradayQuote> = {
    // 1. 開低洗盤翻紅達標 (劇本 A)：open 284.5 < prevClose 286.0，currentPrice 288.5 > prevClose 286.0，vwap 286.5，bias = +0.70%
    '2382': {
      code: '2382',
      open: 284.5,
      currentPrice: 288.5,
      high: 289.0,
      low: 283.5,
      vwap: 286.5,
      isApproxVwap: false,
      volumeLots: 9420,
      changePct: 0.87,
      prevClose: 286.0,
    },
    // 2. 乖離過大被擋：vwap 114.5，currentPrice 118.0，bias = +3.06% (> 2.2%)
    '3231': {
      code: '3231',
      open: 114.0,
      currentPrice: 118.0,
      high: 118.5,
      low: 113.5,
      vwap: 114.5,
      isApproxVwap: false,
      volumeLots: 14850,
      changePct: 4.89,
      prevClose: 112.5,
    },
    // 3. 跌破均價淘汰：vwap 685.0，currentPrice 678.0 (< vwap)
    '3324': {
      code: '3324',
      open: 686.0,
      currentPrice: 678.0,
      high: 690.0,
      low: 676.0,
      vwap: 685.0,
      isApproxVwap: false,
      volumeLots: 2180,
      changePct: -0.59,
      prevClose: 682.0,
    },
  };

  return {
    scanTime: '模擬 09:05 盤前掃描',
    candidates,
    quotes,
  };
}
