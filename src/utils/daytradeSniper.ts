import type { FugleQuoteEntry } from '../api/fugleApi';
import type { MarketType } from '../types';
import { normalizeStockCode, roundTwStockPrice } from './stockHelpers';

export const PREMARKET_SCAN_ENDPOINT = '/api/premarket-scan';
export const REALTIME_QUOTES_ENDPOINT = '/api/realtime-quotes';

export type RealtimeQuoteSource = 'Fugle' | 'MIS備援' | 'Yahoo備援' | 'none';

interface RealtimeQuoteEntry extends FugleQuoteEntry {
  isApproxVwap?: boolean;
}

export const DEFAULT_FEE_DISCOUNT = 0.28; // 2.8 折 (0.1425% * 0.28)
export const DEFAULT_MAX_PRICE = 200; // 單張股價上限（元），0 = 不限
export const DEFAULT_MAX_LOSS_PER_TRADE_NTD = 3000; // 單筆最大可承受虧損（元）
export const DEFAULT_MAX_STOPLOSS_DIST_PCT = 2.0; // 最大停損距離上限（%）
export const DEFAULT_MIN_STOPLOSS_DIST_PCT = 0.5; // 最小停損距離下限（%）：太近代表停利空間不足以覆蓋成本（回測改進）
export const DEFAULT_SCENARIO_B_ENABLED = false; // 劇本 B 預設只觀察、不參與勝出鎖定（回測勝率僅 10%）
export const DEFAULT_MIN_EARLY_VOL_RATIO_PCT = 8.0; // 保留舊設定相容欄位
export const MIN_INTRADAY_VOLUME_LOTS = 500; // 09:05 後當日累積成交量最低門檻（張）
export const MIN_EST_VOL_RATIO = 2.0; // 動態預估全天量比最低門檻（倍）：回測顯示 1.0x→2.0x 勝率與期望值明顯改善
export const MIN_INTRADAY_AMPLITUDE_PCT = 1.8; // 當日即時振幅最低門檻（%）

export const STANDARD_FEE_RATE = 0.001425;
export const DAYTRADE_TAX_RATE = 0.0015; // 當沖證交稅減半 0.15%

export const STORAGE_KEY_SNIPER_SETTINGS = 'tw_stock_daytrade_sniper_settings_v3';
export const STORAGE_KEY_SNIPER_DISCIPLINE = 'tw_stock_daytrade_sniper_discipline_v1';
export const STORAGE_KEY_SNIPER_HISTORY = 'tw_stock_daytrade_sniper_history_v1';

export interface SniperSettings {
  feeDiscount: number;
  maxPrice: number; // 0 代表不限
  maxLossPerTradeNtd: number;
  maxStopLossDistPct: number;
  minStopLossDistPct: number;
  scenarioBEnabled: boolean;
  minEarlyVolRatioPct: number;
}

export const DEFAULT_SNIPER_SETTINGS: SniperSettings = {
  feeDiscount: DEFAULT_FEE_DISCOUNT,
  maxPrice: DEFAULT_MAX_PRICE,
  maxLossPerTradeNtd: DEFAULT_MAX_LOSS_PER_TRADE_NTD,
  maxStopLossDistPct: DEFAULT_MAX_STOPLOSS_DIST_PCT,
  minStopLossDistPct: DEFAULT_MIN_STOPLOSS_DIST_PCT,
  scenarioBEnabled: DEFAULT_SCENARIO_B_ENABLED,
  minEarlyVolRatioPct: DEFAULT_MIN_EARLY_VOL_RATIO_PCT,
};

export interface PreMarketCandidate {
  rank: number;
  market: MarketType;
  marketLabel: '上市' | '上櫃';
  code: string;
  name: string;
  preScore: number;
  prevClose: number;
  prevHigh: number;
  prevLow: number;
  dayChangePct: number;
  amountBillion: number;
  prevVolumeLots: number;
}

export interface PreMarketScanResponse {
  status: string;
  scanDate: string;
  scanTime: string;
  maxPrice: number;
  totalQualified: number;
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

export type MarketClimateStatus = 'tailwind' | 'choppy' | 'headwind';

export interface MarketClimateInfo {
  symbol: 'IX0001' | '0050';
  symbolLabel: string;
  price: number | null;
  changePct: number;
  status: MarketClimateStatus;
  label: string;
}

export type SniperScenarioId = 'A' | 'B' | 'C' | 'D' | 'R' | 'N' | 'V'; // R = 09:30 二次掃描突破；N = 對照組近失；V = V轉做多觀察（N/V 只記錄，不顯示橫幅）

// 劇本 C（逆勢強勢動能・咬一口就跑）固定參數：觀察模式，累積樣本驗證中
export const SCENARIO_C_TAKE_PROFIT_PCT = 1.5; // 快速停利 +1.5% 就走
export const SCENARIO_C_MAX_STOP_DIST_PCT = 0.8; // 停損上限 -0.8%（或跌破均價，取較高者）

// 劇本 D（衝高回落／開低走低放空・咬一口就跑）固定參數：觀察模式，累積樣本驗證中，放空風險較高
export const SCENARIO_D_TAKE_PROFIT_PCT = 1.5; // 回補停利 -1.5% 就回補
export const SCENARIO_D_MAX_STOP_DIST_PCT = 0.8; // 停損上限 +0.8%（或站回均價，取較低者）
export const SCENARIO_D_MAX_NEGATIVE_BIAS_PCT = 2.2; // 防追殺：乖離低於 -2.2% 不給 D
export const SCENARIO_C_NEAR_VWAP_TOLERANCE_PCT = 0.3; // 均價附近觀察：跌破均價但乖離在 -0.3% 內不淘汰（對照組擋錯3筆、擋對1筆）
export const PATH_TRACKING_WINDOW_MINUTES = 20;
export const ROUND_TRIP_COST_PCT = 0.44; // 來回成本%（手續費+當沖稅，未計折扣），勝率期望值口徑 // 劇本 C/D/R 觸發後路徑追蹤窗（咬一口就跑的時間停損）

// 09:30 二次掃描（2026-12-28 新增）：候選池 09:05 遞補後固定，09:12 後才突破均價
// 爆量的「開低後衝」型態原本抓不到（瑞祺電通開低衝漲停為第一例）。
// 09:30–10:15 黃金窗內持續評估候選池 20 檔，觀察模式、不參與勝出鎖定、不自動下單。
export const RESCAN_START_ELAPSED_MINUTES = 30; // 09:30
export const RESCAN_END_ELAPSED_MINUTES = 75; // 10:15
export const RESCAN_MAX_BIAS_PCT = 2.2; // 乖離超過不追高（與劇本 C 紅燈一致）
export const RESCAN_TAKE_PROFIT_PCT = 1.5;

// 劇本 R 降級（2026-12-30）：半年回測 480 筆勝率 25.8%、期望值 -0.50%/筆，為三劇本最差；
// 比照劇本 C 只記錄驗證、不當正式候選，即時提醒只推 A/D。
// D 最佳候選標記（2026-12-30）：回測組合為 D 放空＋09:15 前觸發＋量比 >= 12＋開盤殺下續跌，
// 另記停利 2.5%／停損 1.0%／60 分鐘假設口徑（78 筆勝率 48.7%、期望值 +0.20%/筆，前後段都正，
// 但樣本小、多重篩選有過擬合風險，未實盤驗證，只標記觀察、不改原 D 主判定）。
// 注意：回測母體另含布林 %B >= 0.5，App 目前無此欄位；標記為近似版，盤後判定須註明 %B 未知。
export const DBEST_MIN_EST_VOL_RATIO = 12;
export const DBEST_MAX_ELAPSED_MINUTES = 15; // 09:15 前觸發（elapsed < 15）
export const DBEST_TAKE_PROFIT_PCT = 2.5;
export const DBEST_STOP_LOSS_PCT = 1.0;
export const DBEST_WINDOW_MINUTES = 60;

export type OpeningPatternApprox = '衝上守均價' | '開高被賣下' | '殺下續跌' | '殺下拉回';

/**
 * 開盤型態近似分類：回測 three_paths.py 用 09:00–09:05 分鐘K的 09:05 收盤 vs 開盤與均價分類
 * （收盤 < 開盤且收盤 < 均價 = 殺下續跌）。App 即時報價無 09:05 快照，
 * 這裡以觸發當下現價 vs 開盤與均價近似，欄位名加 Approx 標明不是回測原口徑。
 */
export function classifyOpeningPatternApprox(
  currentPrice: number,
  open: number,
  vwap: number
): OpeningPatternApprox {
  const up = currentPrice > open;
  const above = currentPrice >= vwap;
  if (up && above) return '衝上守均價';
  if (!up && !above) return '殺下續跌';
  if (up && !above) return '殺下拉回';
  return '開高被賣下';
}

export function isDbestCandidate(input: {
  scenarioId: SniperScenarioId | null;
  elapsedMins: number;
  estVolRatio: number | null;
  openingPatternApprox: OpeningPatternApprox | null;
}): boolean {
  return (
    input.scenarioId === 'D' &&
    input.elapsedMins < DBEST_MAX_ELAPSED_MINUTES &&
    input.estVolRatio !== null &&
    input.estVolRatio >= DBEST_MIN_EST_VOL_RATIO &&
    input.openingPatternApprox === '殺下續跌'
  );
}

/**
 * 勝率評分（2026-12-28 AI 議會推薦、使用者同意執行）：觸發後用核心 6 項
 * 等權重打分（每項 0~100、總分平均），只當觀察等級累積驗證，
 * 30 筆初步 / 100 筆中期 / 200~300 筆定案前不當進場指令、不保證獲利。
 * 資金流入族群 App 無資料：標 unknown、以中性 50 分計，待 08:30 報告對照補標，不假造。
 */
export interface WinRateScoreInput {
  scenarioId: SniperScenarioId | null;
  estVolRatio: number | null;
  earlyVolRatioPct: number | null;
  biasPct: number | null;
  openVsPrevClosePct: number | null;
  elapsedMinutesAtTrigger: number | null;
}

export interface WinRateScoreResult {
  winRateScore: number;
  winRateGrade: 'high' | 'mid' | 'low';
  scoreVolRatio: number;
  scoreEarlyVol: number;
  scoreBias: number;
  scoreSectorFlow: number;
  scoreOpen: number;
  scoreTriggerTime: number;
  sectorFlowTag: 'unknown';
}

export function computeWinRateScore(input: WinRateScoreInput): WinRateScoreResult {
  const vol = input.estVolRatio;
  const scoreVolRatio = vol === null ? 0 : vol < 1 ? 0 : vol < 2 ? 40 : vol < 3 ? 70 : vol < 5 ? 90 : 100;
  const early = input.earlyVolRatioPct;
  const scoreEarlyVol = early === null ? 20 : early < 5 ? 20 : early < 15 ? 50 : early <= 30 ? 80 : 100;
  const absBias = input.biasPct === null ? null : Math.abs(input.biasPct);
  const scoreBias = absBias === null ? 0 : absBias <= 0.8 ? 100 : absBias <= 1.5 ? 60 : absBias <= 2.2 ? 30 : 0;
  const scoreSectorFlow = 50; // unknown 中性分
  const open = input.openVsPrevClosePct;
  let scoreOpen: number;
  if (open === null) scoreOpen = 50;
  else if (input.scenarioId === 'D') scoreOpen = open >= 1 && open <= 3 ? 100 : open > 3 && open <= 4 ? 60 : open >= 0 && open < 1 ? 60 : open > 4 ? 30 : 20;
  else scoreOpen = open >= 0 && open <= 2 ? 100 : open >= -1 && open < 0 ? 60 : open > 2 && open <= 4 ? 60 : open > 4 ? 30 : 20;
  const elapsed = input.elapsedMinutesAtTrigger;
  let scoreTriggerTime: number;
  if (elapsed === null) scoreTriggerTime = 50;
  else if (input.scenarioId === 'R') scoreTriggerTime = elapsed < 45 ? 80 : elapsed <= 75 ? 60 : 50;
  else scoreTriggerTime = elapsed <= 15 ? 100 : elapsed <= 30 ? 80 : 50;
  const winRateScore = Math.round(
    (scoreVolRatio + scoreEarlyVol + scoreBias + scoreSectorFlow + scoreOpen + scoreTriggerTime) / 6
  );
  return {
    winRateScore,
    winRateGrade: winRateScore >= 75 ? 'high' : winRateScore >= 60 ? 'mid' : 'low',
    scoreVolRatio,
    scoreEarlyVol,
    scoreBias,
    scoreSectorFlow,
    scoreOpen,
    scoreTriggerTime,
    sectorFlowTag: 'unknown',
  };
}

export function winRateGradeLabel(grade: 'high' | 'mid' | 'low' | null | undefined): string {
  return grade === 'high' ? '高' : grade === 'mid' ? '中' : '低';
}

export interface SniperRiskCalc {
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  riskPerShare: number;
  rewardPerShare: number;
  riskRewardRatio: number;
  stopLossDistPct: number;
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
  | 'watching'
  | 'eliminated'
  | 'waiting_quote';

export type BiasRadarLevel = 'ideal' | 'slight_high' | 'chasing_warning';

export interface BiasRadarInfo {
  biasPct: number;
  level: BiasRadarLevel;
  label: string;
  entryRange: { low: number; high: number };
}

export interface EvaluatedSniperCandidate {
  candidate: PreMarketCandidate;
  quote: SniperIntradayQuote | null;
  status: SniperVerdictStatus;
  badgeText: string;
  reason: string;
  biasPct: number | null;
  biasRadar: BiasRadarInfo | null;
  earlyVolRatioPct: number | null;
  estVolRatio: number | null;
  intradayAmpPct: number | null;
  stopLossDistPct: number | null;
  scenarioId: SniperScenarioId | null;
  scenarioName: string | null;
  bonusScore: number;
  totalScore: number;
  entryRange: { low: number; high: number } | null;
  riskCalc: SniperRiskCalc | null;
  /** 劇本 C 均價附近觀察（跌破均價但乖離 >= -0.3%，未站穩） */
  nearVwapWatch?: boolean;
  /** 劇本 C 大盤順風且條件全過（2026-12-29 降級：只記錄驗證，不當正式候選推薦） */
  scenarioCTailwindCandidate?: boolean;
  /** 開盤型態近似分類（觸發當下現價 vs 開盤/均價，非回測 09:05 快照原口徑） */
  openingPatternApprox?: OpeningPatternApprox | null;
  /** D 最佳候選標記：D＋09:15 前＋量比>=12＋殺下續跌（近似版，%B 未知，只觀察） */
  dbestCandidate?: boolean;
}

export interface HotPoolChange {
  code: string;
  name: string;
  rank: number;
  reason: string;
}

export interface SniperDecisionResult {
  winner: EvaluatedSniperCandidate | null;
  evaluated: EvaluatedSniperCandidate[];
  hasQuotes: boolean;
  /** 09:05 後是否已依開盤量能遞補（候選池 > 5 且已過 5 分鐘） */
  hotPoolRefillActive: boolean;
  /** 遞補進熱門 Top 5 者（盤前不在前 5） */
  hotPoolPromoted: HotPoolChange[];
  /** 被擠掉的盤前前 5 名與原因，供記錄排程查核 */
  hotPoolDisplaced: HotPoolChange[];
}

export type TacticalPhaseId =
  | 'pre_market'
  | 'turbulence'
  | 'radar_watch'
  | 'golden'
  | 'locked';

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

function normalizeMarket(raw: unknown): { market: MarketType; marketLabel: '上市' | '上櫃' } {
  const text = String(raw ?? '').trim().toUpperCase();
  if (text === 'OTC' || text === 'TPEX' || text === 'TWO' || text === '上櫃') {
    return { market: 'OTC', marketLabel: '上櫃' };
  }
  return { market: 'TSE', marketLabel: '上市' };
}

export function classifyMarketClimate(
  symbol: 'IX0001' | '0050',
  price: number | null,
  changePct: number
): MarketClimateInfo {
  const symbolLabel = symbol === 'IX0001' ? '加權指數 (IX0001)' : '元大台灣50 (0050 代理)';
  const roundedPct = Number(changePct.toFixed(2));

  if (roundedPct >= -0.3) {
    return {
      symbol,
      symbolLabel,
      price,
      changePct: roundedPct,
      status: 'tailwind',
      label: '大盤順風・正常執行',
    };
  }

  if (roundedPct > -0.8) {
    return {
      symbol,
      symbolLabel,
      price,
      changePct: roundedPct,
      status: 'choppy',
      label: '大盤偏弱・嚴守停損',
    };
  }

  return {
    symbol,
    symbolLabel,
    price,
    changePct: roundedPct,
    status: 'headwind',
    label: '大盤重挫逆風・強烈建議空手觀望',
  };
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

/**
 * 嚴格以台北時間 (Asia/Taipei) 判斷是否已達或超過 10:15 (>= 10:15:00)
 */
export function isAfter1015Taipei(now: Date = new Date()): boolean {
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

  const totalSec = hour * 3600 + minute * 60 + second;
  return totalSec >= 10 * 3600 + 15 * 60;
}

/**
 * 依台北時間計算自 09:00 開盤至今經過的分鐘數，限制在 1 ~ 270 分鐘（防除以零）
 */
export function getTaipeiElapsedMarketMinutes(now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const elapsed = hour * 60 + minute - 9 * 60;
  return Math.min(270, Math.max(1, elapsed));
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
  const t0910 = 9 * 3600 + 10 * 60;
  const t1015 = 10 * 3600 + 15 * 60;

  if (totalSec >= t0830 && totalSec < t0900) {
    return {
      phase: 'pre_market',
      taipeiTimeText,
      taipeiDateKey,
      title: '盤前準備｜等待開盤',
      subtitle: '確認盤前候選池與昨日高低點，09:00 開盤後過濾前 5 分鐘亂流',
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
      title: '早盤亂流過濾中｜09:05 雷達點名',
      subtitle: '09:00–09:04 開盤多空洗盤劇烈，隱藏進場卡、嚴禁提早追單',
      countdownSeconds: remaining,
      countdownText: formatCountdown(remaining),
    };
  }

  if (totalSec >= t0905 && totalSec < t0910) {
    const remaining = t0910 - totalSec;
    return {
      phase: 'radar_watch',
      taipeiTimeText,
      taipeiDateKey,
      title: '雷達鎖定觀察期（09:10 解鎖）',
      subtitle: '09:05 雷達點名完成，先記住日內均價（VWAP）與早盤高點，靜待 09:10 解鎖進場',
      countdownSeconds: remaining,
      countdownText: formatCountdown(remaining),
    };
  }

  if (totalSec >= t0910 && totalSec < t1015) {
    return {
      phase: 'golden',
      taipeiTimeText,
      taipeiDateKey,
      title: '黃金進場窗',
      subtitle: '09:10–10:15 正式解鎖進場訊號，嚴格遵守乖離雷達與硬性停損',
      countdownSeconds: t1015 - totalSec,
      countdownText: formatCountdown(t1015 - totalSec),
    };
  }

  return {
    phase: 'locked',
    taipeiTimeText,
    taipeiDateKey,
    title: '已過 10:15 黃金時段・今日收工',
    subtitle: '10:15 起量能遞減、假突破增加，系統已強制鎖定開新倉並暫停 10 秒輪詢',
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
    const raw =
      window.localStorage.getItem(STORAGE_KEY_SNIPER_SETTINGS) ||
      window.localStorage.getItem('tw_stock_daytrade_sniper_settings_v2');
    if (!raw) {
      return { ...DEFAULT_SNIPER_SETTINGS };
    }
    const parsed = JSON.parse(raw) as Partial<SniperSettings>;
    const feeDiscount =
      typeof parsed.feeDiscount === 'number' &&
      Number.isFinite(parsed.feeDiscount) &&
      parsed.feeDiscount > 0 &&
      parsed.feeDiscount <= 1
        ? parsed.feeDiscount
        : DEFAULT_FEE_DISCOUNT;
    const maxPrice =
      typeof parsed.maxPrice === 'number' &&
      Number.isFinite(parsed.maxPrice) &&
      parsed.maxPrice >= 0
        ? Math.round(parsed.maxPrice)
        : DEFAULT_MAX_PRICE;
    const maxLossPerTradeNtd =
      typeof parsed.maxLossPerTradeNtd === 'number' &&
      Number.isFinite(parsed.maxLossPerTradeNtd) &&
      parsed.maxLossPerTradeNtd > 0
        ? Math.round(parsed.maxLossPerTradeNtd)
        : DEFAULT_MAX_LOSS_PER_TRADE_NTD;
    const maxStopLossDistPct =
      typeof parsed.maxStopLossDistPct === 'number' &&
      Number.isFinite(parsed.maxStopLossDistPct) &&
      parsed.maxStopLossDistPct > 0
        ? Number(parsed.maxStopLossDistPct.toFixed(2))
        : DEFAULT_MAX_STOPLOSS_DIST_PCT;
    const minStopLossDistPct =
      typeof parsed.minStopLossDistPct === 'number' &&
      Number.isFinite(parsed.minStopLossDistPct) &&
      parsed.minStopLossDistPct >= 0
        ? Number(parsed.minStopLossDistPct.toFixed(2))
        : DEFAULT_MIN_STOPLOSS_DIST_PCT;
    const scenarioBEnabled =
      typeof parsed.scenarioBEnabled === 'boolean'
        ? parsed.scenarioBEnabled
        : DEFAULT_SCENARIO_B_ENABLED;
    const minEarlyVolRatioPct =
      typeof parsed.minEarlyVolRatioPct === 'number' &&
      Number.isFinite(parsed.minEarlyVolRatioPct) &&
      parsed.minEarlyVolRatioPct >= 0
        ? Number(parsed.minEarlyVolRatioPct.toFixed(1))
        : DEFAULT_MIN_EARLY_VOL_RATIO_PCT;

    return {
      feeDiscount,
      maxPrice,
      maxLossPerTradeNtd,
      maxStopLossDistPct,
      minStopLossDistPct,
      scenarioBEnabled,
      minEarlyVolRatioPct,
    };
  } catch {
    return { ...DEFAULT_SNIPER_SETTINGS };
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

/**
 * 當沖鎖定歷史紀錄（只存 App 自己的訊號，不記錄使用者實際交易或持股），
 * 用來日後驗證策略勝率。存在 localStorage，不經後端。
 */
export interface SniperHistoryRecord {
  dateKey: string; // 台北日期 YYYY-MM-DD
  recordedAt: string; // 台北時間 HH:mm:ss
  code: string;
  name: string;
  scenarioId: SniperScenarioId | null;
  scenarioName: string | null;
  entryLow: number | null;
  entryHigh: number | null;
  stopLoss: number;
  takeProfit: number;
  totalScore: number;
  marketStatus: MarketClimateStatus | null;
  marketLabel: string | null;
  marketChangePct: number | null;
  // 以下為劇本 C/D 路徑記錄（2026-12-24 新增，舊紀錄無此欄位、相容讀取）：
  // App 開著且有報價時才追蹤觸發後 20 分鐘路徑；手機沒開 App 時留空，不假造。
  triggerPrice?: number | null;
  triggeredAtMs?: number | null;
  pathOutcome?: 'take_profit' | 'stop_loss' | 'time_stop' | null;
  pathOutcomeAt?: string | null; // 台北時間 HH:mm:ss
  pathOutcomeMinutes?: number | null; // 觸發後幾分鐘碰到
  pathHigh20m?: number | null;
  pathLow20m?: number | null;
  pathLastTrackedAtMs?: number | null;
  pathComplete?: boolean;
  // 分組分析欄位（2026-12-28 檢討補齊，舊紀錄無此欄位、相容讀取）：
  // 沒有這些欄位就無法依量比/乖離/前日漲幅/大盤方向分組算勝率。
  biasPct?: number | null; // 觸發時距均價乖離%
  estVolRatio?: number | null; // 觸發時預估量比
  earlyVolRatioPct?: number | null; // 早盤量佔昨量%
  prevDayChangePct?: number | null; // 前日漲幅%
  openVsPrevClosePct?: number | null; // 開盤 vs 昨收%
  triggerChangePct?: number | null; // 觸發時漲跌%
  vwapAtTrigger?: number | null;
  intradayAmpPct?: number | null; // 觸發時當日振幅%
  stopLossDistPct?: number | null;
  preScore?: number | null;
  candidateRank?: number | null;
  isEtf?: boolean; // ETF 波動小、1.5% 停利常到不了，分開統計
  excludeFromStats?: boolean; // 2026-12-29：ETF 或停損距>1.2% 只記錄、不計入正式統計
  excludeReason?: string | null;
  nearVwapWatch?: boolean;
  tailwindCandidate?: boolean;
  scenarioSubtype?: string | null; // D1/D2 或對照組差哪一項
  quoteApproxVwap?: boolean; // 均價是否為備援近似值（判讀品質標記）
  elapsedMinutesAtTrigger?: number | null;
  // 路徑結果補齊（2026-12-28）：出場價與扣成本損益，勝率與期望值直接可算
  pathOutcomePrice?: number | null; // 先碰停利/停損當下價，或 20 分鐘時間停損價
  pathNetPnlPct?: number | null; // 扣來回成本 0.44% 後損益%（D 放空反向計算）
  pathMaxFavorablePct?: number | null; // 20 分鐘內最大有利幅度%
  pathMaxAdversePct?: number | null; // 20 分鐘內最大不利幅度%
  // 勝率評分與 11 特徵補齊（2026-12-28 議會執行，舊紀錄無此欄位、相容讀取）
  winRateScore?: number | null;
  winRateGrade?: 'high' | 'mid' | 'low' | null;
  scoreVolRatio?: number | null;
  scoreEarlyVol?: number | null;
  scoreBias?: number | null;
  scoreSectorFlow?: number | null;
  scoreOpen?: number | null;
  scoreTriggerTime?: number | null;
  sectorFlowTag?: string | null; // 資金流入族群：App 無資料 unknown，待 08:30 報告對照
  newsSentimentTag?: string | null; // 消息面：App 無資料 unknown，待 08:30 報告對照
  dayTradingRatioPct?: number | null; // 當沖占比：盤中無資料 null，不假造
  // D 最佳候選標記（2026-12-30 新增，舊紀錄無此欄位、相容讀取）：
  // 原 D 主判定（1.5%/0.8%/20分鐘）不變；以下另記 2.5%/1.0%/60分鐘假設口徑供盤後分鐘K判定。
  openingPatternApprox?: OpeningPatternApprox | null;
  dbestCandidate?: boolean;
  dbestTakeProfit?: number | null; // 觸發價 -2.5%（放空回補）
  dbestStopLoss?: number | null; // 觸發價 +1.0%
  dbestWindowMinutes?: number | null; // 60
  dbestPctbKnown?: boolean; // 回測母體含布林 %B>=0.5，App 無此資料，固定 false 標明近似版
}

const MAX_HISTORY_RECORDS = 200;

export function loadSniperHistory(): SniperHistoryRecord[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_SNIPER_HISTORY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SniperHistoryRecord =>
        !!item &&
        typeof item === 'object' &&
        typeof (item as SniperHistoryRecord).dateKey === 'string' &&
        typeof (item as SniperHistoryRecord).code === 'string'
    );
  } catch {
    return [];
  }
}

export function saveSniperHistory(records: SniperHistoryRecord[]): void {
  try {
    window.localStorage.setItem(
      STORAGE_KEY_SNIPER_HISTORY,
      JSON.stringify(records.slice(0, MAX_HISTORY_RECORDS))
    );
  } catch {
    // ignore storage quota errors
  }
}

/** 同一天同一檔同一劇本只保留一筆（更新為最新鎖定價位）；不同標的、不同劇本各自保留。回傳是否真的有變動。 */
export function upsertSniperHistoryRecord(record: SniperHistoryRecord): {
  records: SniperHistoryRecord[];
  changed: boolean;
} {
  const existing = loadSniperHistory();
  const idx = existing.findIndex(
    (item) =>
      item.dateKey === record.dateKey &&
      item.code === record.code &&
      item.scenarioId === record.scenarioId
  );
  if (idx >= 0) {
    const prev = existing[idx];
    const sameSignal =
      prev.scenarioId === record.scenarioId &&
      prev.entryLow === record.entryLow &&
      prev.entryHigh === record.entryHigh &&
      prev.stopLoss === record.stopLoss &&
      prev.takeProfit === record.takeProfit &&
      prev.marketStatus === record.marketStatus;
    if (sameSignal) return { records: existing, changed: false };
    const next = [...existing];
    next[idx] = record;
    saveSniperHistory(next);
    return { records: next, changed: true };
  }
  const next = [record, ...existing].slice(0, MAX_HISTORY_RECORDS);
  saveSniperHistory(next);
  return { records: next, changed: true };
}

/**
 * 劇本 C／D 觀察訊號只記第一次觸發的價位：咬一口就跑的樣本要用觸發當下
 * 的進場區間驗證，之後價格移動不能覆蓋，否則會把樣本改成事後價格。
 * 同一天同一檔同一劇本已存在就不動；先觸發 C、後觸發 D 會各留一筆。
 */
export function insertSniperHistoryRecordIfAbsent(record: SniperHistoryRecord): {
  records: SniperHistoryRecord[];
  changed: boolean;
} {
  const existing = loadSniperHistory();
  const alreadyRecorded = existing.some(
    (item) =>
      item.dateKey === record.dateKey &&
      item.code === record.code &&
      item.scenarioId === record.scenarioId
  );
  if (alreadyRecorded) return { records: existing, changed: false };
  const next = [record, ...existing].slice(0, MAX_HISTORY_RECORDS);
  saveSniperHistory(next);
  return { records: next, changed: true };
}

/**
 * 劇本 C/D 路徑追蹤（純函式，可模擬驗證）：觸發後 20 分鐘內，
 * 以每次報價更新最高/最低，並判定先碰到停利還是停損；
 * 20 分鐘到都沒碰到 = 時間停損。只用實際觀察到的報價：
 * 若兩次觀察間隔過久（App 沒開/沒報價），不硬判時間停損，結果留空。
 */
export function applyPathTrackingToRecord(
  record: SniperHistoryRecord,
  currentPrice: number | null | undefined,
  nowMs: number,
  outcomeAtText: string
): SniperHistoryRecord {
  if (!record.scenarioId) return record;
  if (record.pathComplete || record.pathOutcome) return record;
  if (!record.triggeredAtMs || currentPrice === null || currentPrice === undefined || !Number.isFinite(currentPrice) || currentPrice <= 0) {
    return record;
  }
  const elapsedMinutes = (nowMs - record.triggeredAtMs) / 60000;
  if (elapsedMinutes < 0) return record;
  const windowMs = PATH_TRACKING_WINDOW_MINUTES * 60000;
  const lastTrackedAtMs = record.pathLastTrackedAtMs ?? record.triggeredAtMs;
  const gapMs = nowMs - lastTrackedAtMs;

  // 超過 20 分鐘窗才回來觀察、且中間有明顯空窗：路徑不完整，不假造結果
  if (elapsedMinutes > PATH_TRACKING_WINDOW_MINUTES && gapMs > 90000) {
    return record;
  }

  const withinWindow = nowMs - record.triggeredAtMs <= windowMs;
  const next: SniperHistoryRecord = {
    ...record,
    pathHigh20m: withinWindow
      ? Math.max(record.pathHigh20m ?? currentPrice, currentPrice)
      : record.pathHigh20m ?? null,
    pathLow20m: withinWindow
      ? Math.min(record.pathLow20m ?? currentPrice, currentPrice)
      : record.pathLow20m ?? null,
    pathLastTrackedAtMs: nowMs,
  };

  const isLong = record.scenarioId !== 'D';
  const hitTakeProfit = isLong
    ? currentPrice >= record.takeProfit
    : currentPrice <= record.takeProfit;
  const hitStopLoss = isLong
    ? currentPrice <= record.stopLoss
    : currentPrice >= record.stopLoss;

  if (withinWindow && (hitTakeProfit || hitStopLoss)) {
    next.pathOutcome = hitTakeProfit ? 'take_profit' : 'stop_loss';
    next.pathOutcomeAt = outcomeAtText;
    next.pathOutcomeMinutes = Number(elapsedMinutes.toFixed(1));
    next.pathComplete = true;
    next.pathOutcomePrice = currentPrice;
  } else if (elapsedMinutes >= PATH_TRACKING_WINDOW_MINUTES && gapMs <= 90000) {
    next.pathOutcome = 'time_stop';
    next.pathOutcomeAt = outcomeAtText;
    next.pathOutcomeMinutes = PATH_TRACKING_WINDOW_MINUTES;
    next.pathComplete = true;
    next.pathOutcomePrice = currentPrice; // 時間停損出場價（舊紀錄缺此欄位導致無法算損益）
  }
  if (next.pathComplete && record.triggerPrice && next.pathOutcomePrice) {
    const grossPct = isLong
      ? ((next.pathOutcomePrice - record.triggerPrice) / record.triggerPrice) * 100
      : ((record.triggerPrice - next.pathOutcomePrice) / record.triggerPrice) * 100;
    next.pathNetPnlPct = Number((grossPct - ROUND_TRIP_COST_PCT).toFixed(2));
    const high = next.pathHigh20m ?? record.triggerPrice;
    const low = next.pathLow20m ?? record.triggerPrice;
    next.pathMaxFavorablePct = Number(
      (((isLong ? high : record.triggerPrice) - (isLong ? record.triggerPrice : low)) / record.triggerPrice * 100).toFixed(2)
    );
    next.pathMaxAdversePct = Number(
      (((isLong ? record.triggerPrice : high) - (isLong ? low : record.triggerPrice)) / record.triggerPrice * 100).toFixed(2)
    );
  }
  return next;
}

/** 用最新報價批次更新所有未完成的 C/D/R 路徑紀錄，回傳是否有變動。 */
export function updateSniperHistoryPaths(
  records: SniperHistoryRecord[],
  quotesMap: Record<string, SniperIntradayQuote>,
  nowMs: number,
  outcomeAtText: string
): { records: SniperHistoryRecord[]; changed: boolean } {
  let changed = false;
  const next = records.map((record) => {
    const quote = quotesMap[normalizeStockCode(record.code)];
    const updated = applyPathTrackingToRecord(record, quote?.currentPrice, nowMs, outcomeAtText);
    if (updated !== record) changed = true;
    return updated;
  });
  return { records: changed ? next : records, changed };
}

export function clearSniperHistory(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY_SNIPER_HISTORY);
  } catch {
    // ignore storage errors
  }
}

/**
 * 路徑結果雲端上傳（2026-12-28 使用者同意）：歷史紀錄原本只存手機 localStorage，
 * 助理讀不到、勝率算不出來。觸發與路徑結果經自家 /api/path-log 上傳雲端共用空間，
 * 只含公開行情與 App 訊號，絕不含帳號、持股或實際交易。上傳失敗不影響 App 使用，
 * 下次報價更新會重試（以 dateKey+code+scenarioId+outcome 為去重鍵）。
 */
export const PATH_LOG_ENDPOINT = '/api/path-log';
const STORAGE_KEY_PATH_LOG_SYNCED = 'tw_stock_sniper_path_log_synced_v1';

export function pathLogRecordId(record: SniperHistoryRecord): string {
  return `${record.dateKey}|${normalizeStockCode(record.code)}|${record.scenarioId ?? 'none'}`;
}

export function pathLogSyncKey(record: SniperHistoryRecord): string {
  return `${pathLogRecordId(record)}|${record.pathOutcome ?? 'pending'}`;
}

export function buildPathLogPayload(record: SniperHistoryRecord): Record<string, unknown> {
  return {
    id: pathLogRecordId(record),
    dateKey: record.dateKey,
    recordedAt: record.recordedAt,
    code: normalizeStockCode(record.code),
    name: record.name,
    scenarioId: record.scenarioId,
    scenarioName: record.scenarioName,
    scenarioSubtype: record.scenarioSubtype ?? null,
    entryLow: record.entryLow,
    entryHigh: record.entryHigh,
    stopLoss: record.stopLoss,
    takeProfit: record.takeProfit,
    totalScore: record.totalScore,
    marketStatus: record.marketStatus,
    marketChangePct: record.marketChangePct,
    triggerPrice: record.triggerPrice ?? null,
    triggeredAtMs: record.triggeredAtMs ?? null,
    biasPct: record.biasPct ?? null,
    estVolRatio: record.estVolRatio ?? null,
    earlyVolRatioPct: record.earlyVolRatioPct ?? null,
    prevDayChangePct: record.prevDayChangePct ?? null,
    openVsPrevClosePct: record.openVsPrevClosePct ?? null,
    triggerChangePct: record.triggerChangePct ?? null,
    vwapAtTrigger: record.vwapAtTrigger ?? null,
    intradayAmpPct: record.intradayAmpPct ?? null,
    stopLossDistPct: record.stopLossDistPct ?? null,
    preScore: record.preScore ?? null,
    candidateRank: record.candidateRank ?? null,
    isEtf: record.isEtf ?? false,
    excludeFromStats:
      record.excludeFromStats ??
      Boolean(record.isEtf || (record.stopLossDistPct ?? 0) > 1.2),
    excludeReason:
      record.excludeReason ??
      (record.isEtf
        ? 'ETF'
        : (record.stopLossDistPct ?? 0) > 1.2
          ? '停損距>1.2%'
          : null),
    nearVwapWatch: record.nearVwapWatch ?? false,
    tailwindCandidate: record.tailwindCandidate ?? false,
    quoteApproxVwap: record.quoteApproxVwap ?? false,
    elapsedMinutesAtTrigger: record.elapsedMinutesAtTrigger ?? null,
    pathOutcome: record.pathOutcome ?? null,
    pathOutcomeAt: record.pathOutcomeAt ?? null,
    pathOutcomeMinutes: record.pathOutcomeMinutes ?? null,
    pathOutcomePrice: record.pathOutcomePrice ?? null,
    pathNetPnlPct: record.pathNetPnlPct ?? null,
    pathHigh20m: record.pathHigh20m ?? null,
    pathLow20m: record.pathLow20m ?? null,
    pathMaxFavorablePct: record.pathMaxFavorablePct ?? null,
    pathMaxAdversePct: record.pathMaxAdversePct ?? null,
    pathComplete: record.pathComplete ?? false,
    winRateScore: record.winRateScore ?? null,
    winRateGrade: record.winRateGrade ?? null,
    scoreVolRatio: record.scoreVolRatio ?? null,
    scoreEarlyVol: record.scoreEarlyVol ?? null,
    scoreBias: record.scoreBias ?? null,
    scoreSectorFlow: record.scoreSectorFlow ?? null,
    scoreOpen: record.scoreOpen ?? null,
    scoreTriggerTime: record.scoreTriggerTime ?? null,
    sectorFlowTag: record.sectorFlowTag ?? 'unknown',
    newsSentimentTag: record.newsSentimentTag ?? 'unknown',
    dayTradingRatioPct: record.dayTradingRatioPct ?? null,
    openingPatternApprox: record.openingPatternApprox ?? null,
    dbestCandidate: record.dbestCandidate ?? false,
    dbestTakeProfit: record.dbestTakeProfit ?? null,
    dbestStopLoss: record.dbestStopLoss ?? null,
    dbestWindowMinutes: record.dbestWindowMinutes ?? null,
    dbestPctbKnown: record.dbestPctbKnown ?? false,
  };
}

function loadPathLogSyncedKeys(): Set<string> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_PATH_LOG_SYNCED);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

function savePathLogSyncedKeys(keys: Set<string>): void {
  try {
    window.localStorage.setItem(STORAGE_KEY_PATH_LOG_SYNCED, JSON.stringify([...keys].slice(-500)));
  } catch {
    // ignore
  }
}

/** 把尚未上傳（或路徑結果剛出來）的紀錄上傳雲端；回傳成功筆數。失敗靜默、下次重試。 */
export async function syncPathLogToCloud(records: SniperHistoryRecord[]): Promise<number> {
  const synced = loadPathLogSyncedKeys();
  let uploaded = 0;
  for (const record of records) {
    if (!record.scenarioId || !record.triggeredAtMs) continue;
    const key = pathLogSyncKey(record);
    if (synced.has(key)) continue;
    try {
      const res = await fetch(PATH_LOG_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPathLogPayload(record)),
      });
      if (!res.ok) continue;
      synced.add(key);
      uploaded += 1;
    } catch {
      // 網路失敗不擋畫面，下次報價更新重試
    }
  }
  if (uploaded > 0) savePathLogSyncedKeys(synced);
  return uploaded;
}

/**
 * 呼叫專案內建 Vercel Serverless API (/api/premarket-scan) 取得盤前 Top 20 候選池（09:05 依今日量能遞補熱門 Top 5）
 */
export async function fetchPreMarketTop5(
  maxPrice: number = DEFAULT_MAX_PRICE,
  timeoutMs = 15000
): Promise<PreMarketScanResponse> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  const safeMaxPrice = Number.isFinite(maxPrice) && maxPrice >= 0 ? Math.round(maxPrice) : DEFAULT_MAX_PRICE;

  try {
    const res = await fetch(
      `${PREMARKET_SCAN_ENDPOINT}?maxPrice=${encodeURIComponent(String(safeMaxPrice))}&_t=${Date.now()}`,
      {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      }
    );

    if (!res.ok) {
      throw new Error(`盤前掃描 API 異常 (HTTP ${res.status})`);
    }

    const raw = (await res.json()) as {
      status?: string;
      scanDate?: string;
      scanTime?: string;
      maxPrice?: number;
      totalQualified?: number;
      data?: Array<Record<string, unknown>>;
      message?: string;
    };

    if (!raw || raw.status !== 'ok') {
      throw new Error(raw?.message || '盤前掃描回傳狀態異常');
    }

    const rows = Array.isArray(raw.data) ? raw.data : [];
    const normalized: PreMarketCandidate[] = rows.slice(0, 20).map((item, idx) => {
      const { market, marketLabel } = normalizeMarket(item.market);
      const code = normalizeStockCode(item.code);
      return {
        rank: Math.max(1, Math.floor(toFiniteNumber(item.rank, idx + 1))),
        market,
        marketLabel,
        code,
        name: String(item.name ?? '').trim() || code,
        preScore: toFiniteNumber(item.preScore, 0),
        prevClose: toFiniteNumber(item.prevClose, 0),
        prevHigh: toFiniteNumber(item.prevHigh, 0),
        prevLow: toFiniteNumber(item.prevLow, 0),
        dayChangePct: toFiniteNumber(item.dayChangePct, 0),
        amountBillion: toFiniteNumber(item.amountBillion, 0),
        prevVolumeLots: Math.max(0, Math.round(toFiniteNumber(item.prevVolumeLots, 0))),
      };
    });

    return {
      status: raw.status,
      scanDate: String(raw.scanDate ?? ''),
      scanTime: String(raw.scanTime ?? ''),
      maxPrice: Math.max(0, Math.round(toFiniteNumber(raw.maxPrice, safeMaxPrice))),
      totalQualified: Math.max(0, Math.floor(toFiniteNumber(raw.totalQualified, normalized.length))),
      data: normalized,
    };
  } finally {
    window.clearTimeout(timer);
  }
}

const MARKET_CLIMATE_CACHE_TTL_MS = 60_000;

let marketClimateMemoryCache: {
  configured: boolean;
  source: RealtimeQuoteSource;
  climate: MarketClimateInfo | null;
  fetchedAt: number;
} | null = null;

function normalizeQuoteSource(raw: unknown): RealtimeQuoteSource {
  if (raw === 'Fugle' || raw === 'MIS備援' || raw === 'Yahoo備援') {
    return raw;
  }
  return 'none';
}

/**
 * 獨立節流抓取大盤氣候（IX0001，無資料則備援 0050）：
 * 透過統一三層備援端點 /api/realtime-quotes，60 秒內直接回傳記憶體快取，
 * 不跟著 10 秒個股輪詢重複消耗 API 額度
 */
export async function fetchMarketClimateThrottled(
  force = false,
  timeoutMs = 10000
): Promise<{
  configured: boolean;
  source: RealtimeQuoteSource;
  marketClimate: MarketClimateInfo | null;
  fromCache: boolean;
}> {
  const now = Date.now();
  if (
    !force &&
    marketClimateMemoryCache &&
    now - marketClimateMemoryCache.fetchedAt < MARKET_CLIMATE_CACHE_TTL_MS
  ) {
    return {
      configured: marketClimateMemoryCache.configured,
      source: marketClimateMemoryCache.source,
      marketClimate: marketClimateMemoryCache.climate,
      fromCache: true,
    };
  }

  const fetchSymbolQuote = async (
    symbolParam: string
  ): Promise<{
    configured: boolean;
    source: RealtimeQuoteSource;
    quotes: Record<string, RealtimeQuoteEntry>;
  }> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(
        `${REALTIME_QUOTES_ENDPOINT}?symbols=${encodeURIComponent(symbolParam)}&_t=${Date.now()}`,
        {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
        }
      );
      if (!res.ok) {
        throw new Error(`即時報價代理錯誤 (HTTP ${res.status})`);
      }
      const payload = (await res.json()) as {
        configured?: boolean;
        source?: string;
        quotes?: Record<string, RealtimeQuoteEntry>;
      };
      const source = normalizeQuoteSource(payload?.source);
      if (!payload || !payload.configured || !payload.quotes) {
        return { configured: false, source, quotes: {} };
      }
      return { configured: true, source, quotes: payload.quotes };
    } finally {
      window.clearTimeout(timer);
    }
  };

  // 先抓加權指數 IX0001，僅在取不到漲跌幅時才備援抓 0050（節省額度）
  const ixRes = await fetchSymbolQuote('TSE:IX0001');
  if (!ixRes.configured) {
    marketClimateMemoryCache = {
      configured: false,
      source: ixRes.source,
      climate: null,
      fetchedAt: now,
    };
    return { configured: false, source: ixRes.source, marketClimate: null, fromCache: false };
  }

  let climate: MarketClimateInfo | null = null;
  let usedSource: RealtimeQuoteSource = ixRes.source;
  const ixQuote = ixRes.quotes['IX0001'];
  if (ixQuote && typeof ixQuote.changePct === 'number' && Number.isFinite(ixQuote.changePct)) {
    climate = classifyMarketClimate('IX0001', ixQuote.price, ixQuote.changePct);
  } else {
    const etfRes = await fetchSymbolQuote('TSE:0050');
    if (etfRes.source !== 'none') {
      usedSource = etfRes.source;
    }
    const etfQuote = etfRes.quotes['0050'];
    if (
      etfQuote &&
      typeof etfQuote.changePct === 'number' &&
      Number.isFinite(etfQuote.changePct)
    ) {
      climate = classifyMarketClimate('0050', etfQuote.price, etfQuote.changePct);
    }
  }

  marketClimateMemoryCache = {
    configured: true,
    source: usedSource,
    climate,
    fetchedAt: now,
  };

  return {
    configured: true,
    source: usedSource,
    marketClimate: climate,
    fromCache: false,
  };
}

/**
 * 若前一次該檔已有有效 VWAP 且備援管道僅回傳近似值時，做指數平滑防呆
 * （避免切換備援瞬間均價劇烈跳動導致誤判淘汰）
 */
export function mergeQuotesWithVwapSmoothing(
  prevQuotes: Record<string, SniperIntradayQuote>,
  nextQuotes: Record<string, SniperIntradayQuote>
): Record<string, SniperIntradayQuote> {
  const merged: Record<string, SniperIntradayQuote> = {};

  for (const [code, nextQuote] of Object.entries(nextQuotes)) {
    const prevQuote = prevQuotes[code];
    const hasPrevValidVwap =
      prevQuote !== undefined &&
      typeof prevQuote.vwap === 'number' &&
      Number.isFinite(prevQuote.vwap) &&
      prevQuote.vwap > 0;

    if (hasPrevValidVwap && nextQuote.isApproxVwap) {
      const prevVwap = prevQuote.vwap as number;
      const nextVwap =
        typeof nextQuote.vwap === 'number' && Number.isFinite(nextQuote.vwap) && nextQuote.vwap > 0
          ? nextQuote.vwap
          : null;

      const smoothedVwap =
        nextVwap !== null
          ? Number((prevVwap * 0.7 + nextVwap * 0.3).toFixed(2))
          : prevVwap;

      merged[code] = {
        ...nextQuote,
        vwap: smoothedVwap,
        isApproxVwap: true,
      };
    } else {
      merged[code] = nextQuote;
    }
  }

  return merged;
}

/**
 * 透過統一三層自動備援端點 (/api/realtime-quotes) 抓取候選池（最多 20 檔）即時報價
 * （Fugle 主力 → 證交所 MIS 第一備援 → Yahoo Finance 第二備援）
 */
export async function fetchSniperFugleQuotes(
  candidates: PreMarketCandidate[],
  timeoutMs = 12000
): Promise<{
  configured: boolean;
  source: RealtimeQuoteSource;
  quotes: Record<string, SniperIntradayQuote>;
}> {
  if (candidates.length === 0) {
    return { configured: true, source: 'none', quotes: {} };
  }

  const symbolsParam = candidates
    .slice(0, 20)
    .map((c) => `${c.market}:${normalizeStockCode(c.code)}`)
    .join(',');

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(
      `${REALTIME_QUOTES_ENDPOINT}?symbols=${encodeURIComponent(symbolsParam)}&_t=${Date.now()}`,
      {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      }
    );

    if (!res.ok) {
      throw new Error(`即時報價代理錯誤 (HTTP ${res.status})`);
    }

    const payload = (await res.json()) as {
      configured?: boolean;
      source?: string;
      quotes?: Record<string, RealtimeQuoteEntry>;
    };

    const source = normalizeQuoteSource(payload?.source);

    if (!payload || !payload.configured || !payload.quotes) {
      return { configured: false, source, quotes: {} };
    }

    const quotes: Record<string, SniperIntradayQuote> = {};
    for (const c of candidates.slice(0, 20)) {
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
      let isApproxVwap = Boolean(q.isApproxVwap) || source !== 'Fugle';

      if (vwap === null && high !== null && low !== null && currentPrice !== null) {
        if (open !== null) {
          vwap = Number(((open + high + low + currentPrice) / 4).toFixed(2));
        } else {
          vwap = Number(((high + low + currentPrice) / 3).toFixed(2));
        }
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

    return { configured: true, source, quotes };
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * 防追高乖離雷達：
 * - 0% <= 乖離 <= +0.5%（綠燈）：絕佳狙擊點（貼近均價，可掛限價承接）
 * - +0.5% < 乖離 <= +0.8%（淺綠／藍燈）：略高於均價（建議掛限價等回測均價成交）
 * - 乖離 > +0.8%（強制黃燈警告，禁止亮綠燈）：已拉高（乖離 +X.XX%）・嚴禁市價追高，等回測均價線再接
 *   並將建議掛單價直接錨定在 VWAP ~ VWAP * 1.003 區間
 */
export function evaluateBiasRadar(currentPrice: number, vwap: number): BiasRadarInfo {
  const biasPct = Number((((currentPrice - vwap) / vwap) * 100).toFixed(2));
  const vwapRounded = roundTwStockPrice(vwap);
  const vwapUpperTight = roundTwStockPrice(vwap * 1.003);
  const currentRounded = roundTwStockPrice(currentPrice);

  if (biasPct > 0.8) {
    return {
      biasPct,
      level: 'chasing_warning',
      label: `已拉高（乖離 +${biasPct.toFixed(2)}%）・嚴禁市價追高，等回測均價線再接`,
      entryRange: {
        low: Math.min(vwapRounded, vwapUpperTight),
        high: Math.max(vwapRounded, vwapUpperTight),
      },
    };
  }

  if (biasPct > 0.5) {
    const vwapUpperMid = roundTwStockPrice(vwap * 1.005);
    return {
      biasPct,
      level: 'slight_high',
      label: '略高於均價（建議掛限價等回測均價成交）',
      entryRange: {
        low: Math.min(vwapRounded, vwapUpperMid),
        high: Math.max(vwapRounded, Math.min(currentRounded, vwapUpperMid)),
      },
    };
  }

  return {
    biasPct,
    level: 'ideal',
    label: '絕佳狙擊點（貼近均價，可掛限價承接）',
    entryRange: {
      low: Math.min(vwapRounded, currentRounded),
      high: Math.max(vwapRounded, currentRounded),
    },
  };
}

export function calculateDaytradeRisk(
  entryPrice: number,
  stopLoss: number,
  feeDiscount: number = DEFAULT_FEE_DISCOUNT,
  takeProfitOverride?: number,
  direction: 'long' | 'short' = 'long'
): SniperRiskCalc {
  const safeEntry = roundTwStockPrice(entryPrice);
  const safeStop = roundTwStockPrice(stopLoss);
  const isShort = direction === 'short';
  // 做多：停損在進場價下方；放空（劇本 D）：停損在放空價上方
  const riskPerShare = Math.max(
    0,
    Number(((isShort ? safeStop - safeEntry : safeEntry - safeStop)).toFixed(2))
  );
  // 劇本 C/D 用固定 ±1.5% 快速停利覆寫；未傳入時維持原本 1:1.8 推算（不影響劇本 A/B）
  const rawTakeProfit =
    takeProfitOverride !== undefined &&
    (isShort ? takeProfitOverride < safeEntry : takeProfitOverride > safeEntry)
      ? takeProfitOverride
      : isShort
        ? safeEntry - riskPerShare * 1.8
        : safeEntry + riskPerShare * 1.8;
  const takeProfit = roundTwStockPrice(rawTakeProfit);
  const rewardPerShare = Math.max(
    0,
    Number(((isShort ? safeEntry - takeProfit : takeProfit - safeEntry)).toFixed(2))
  );
  const stopLossDistPct =
    safeEntry > 0 ? Number(((riskPerShare / safeEntry) * 100).toFixed(2)) : 0;

  const entryAmount = safeEntry * 1000;
  const stopAmount = safeStop * 1000;
  const tpAmount = takeProfit * 1000;

  // 做多：買進費（進場）+ 賣出費/稅（停損賣出）；放空：賣出費/稅（放空，稅基為賣出金額）+ 買回費（停損回補）
  const buyFeeNtd = Math.round(
    (isShort ? stopAmount : entryAmount) * STANDARD_FEE_RATE * feeDiscount
  );
  const sellFeeNtd = Math.round(
    (isShort ? entryAmount : stopAmount) * STANDARD_FEE_RATE * feeDiscount
  );
  const taxNtd = Math.round((isShort ? entryAmount : stopAmount) * DAYTRADE_TAX_RATE);
  const totalFeeTaxNtd = buyFeeNtd + sellFeeNtd + taxNtd;

  const priceLossNtd = Math.round(riskPerShare * 1000);
  const maxLossNtd = priceLossNtd + totalFeeTaxNtd;

  const tpFeeNtd = Math.round(tpAmount * STANDARD_FEE_RATE * feeDiscount);
  const tpTaxNtd = Math.round((isShort ? entryAmount : tpAmount) * DAYTRADE_TAX_RATE);
  const estNetProfitNtd =
    Math.round(rewardPerShare * 1000) -
    (isShort
      ? sellFeeNtd + tpFeeNtd + tpTaxNtd
      : buyFeeNtd + tpFeeNtd + tpTaxNtd);

  return {
    entryPrice: safeEntry,
    stopLoss: safeStop,
    takeProfit,
    riskPerShare,
    rewardPerShare,
    riskRewardRatio: riskPerShare > 0 ? Number((rewardPerShare / riskPerShare).toFixed(2)) : 1.8,
    stopLossDistPct,
    buyFeeNtd,
    sellFeeNtd,
    taxNtd,
    totalFeeTaxNtd,
    priceLossNtd,
    maxLossNtd,
    estNetProfitNtd,
  };
}


export interface RescanBreakout {
  candidate: PreMarketCandidate;
  quote: SniperIntradayQuote;
  biasPct: number;
  estVolRatio: number;
  earlyVolRatioPct: number | null;
  entryRange: { low: number; high: number };
  stopLoss: number;
  takeProfit: number;
  strengthScore: number;
}

/**
 * 09:30 二次掃描突破判定（純函式，可模擬驗證）：
 * 09:30–10:15 內評估候選池 20 檔，找「09:12 後突破均價」型態——
 * 現價站上均價、乖離 0%～2.2%（超過不追）、現價高於開盤、預估量比 >= 2.0。
 * 排除已觸發劇本 C 者避免重複橫幅；最多回傳最強 1 檔（量比為主、早盤量佔昨量為輔）。
 * 觀察區間回測均價附近（均價～均價+0.3%，不超過現價）；停利 +1.5%；
 * 停損取均價與現價 -0.8% 較高者，但距離至少 0.5%（太貼易被掃）、至多 0.8%。
 */
export function evaluateRescanBreakout(
  candidates: PreMarketCandidate[],
  quotesMap: Record<string, SniperIntradayQuote>,
  elapsedMins: number,
  excludedCodes: ReadonlySet<string> = new Set()
): RescanBreakout | null {
  if (elapsedMins < RESCAN_START_ELAPSED_MINUTES || elapsedMins > RESCAN_END_ELAPSED_MINUTES) {
    return null;
  }
  let best: RescanBreakout | null = null;
  for (const candidate of candidates.slice(0, 20)) {
    const code = normalizeStockCode(candidate.code);
    if (excludedCodes.has(code)) continue;
    const quote = quotesMap[code] ?? null;
    if (
      !quote ||
      quote.currentPrice === null ||
      quote.open === null ||
      quote.vwap === null ||
      quote.vwap <= 0 ||
      quote.volumeLots === null ||
      candidate.prevVolumeLots <= 0
    ) {
      continue;
    }
    const { currentPrice, open, vwap } = quote;
    if (currentPrice < vwap || currentPrice <= open) continue;
    const biasPct = Number((((currentPrice - vwap) / vwap) * 100).toFixed(2));
    if (biasPct < 0 || biasPct > RESCAN_MAX_BIAS_PCT) continue;
    const estVolRatio = Number(
      (((quote.volumeLots / Math.max(1, elapsedMins)) * 270) / candidate.prevVolumeLots).toFixed(2)
    );
    if (estVolRatio < MIN_EST_VOL_RATIO) continue;
    const earlyVolRatioPct = Number(((quote.volumeLots / candidate.prevVolumeLots) * 100).toFixed(1));
    const strengthScore = estVolRatio * 10 + Math.min(earlyVolRatioPct, 60) / 6;
    const stopLossRaw = Math.min(
      Math.max(vwap, currentPrice * 0.992),
      currentPrice * 0.995
    );
    const item: RescanBreakout = {
      candidate,
      quote,
      biasPct,
      estVolRatio,
      earlyVolRatioPct,
      entryRange: {
        low: roundTwStockPrice(vwap),
        high: roundTwStockPrice(Math.min(currentPrice, vwap * 1.003)),
      },
      stopLoss: roundTwStockPrice(stopLossRaw),
      takeProfit: roundTwStockPrice(currentPrice * (1 + RESCAN_TAKE_PROFIT_PCT / 100)),
      strengthScore,
    };
    if (!best || item.strengthScore > best.strengthScore) best = item;
  }
  return best;
}

/**
 * 09:05 單一標的決策與淘汰引擎（候選池 20 遞補熱門 Top 5 + 實戰硬性風控與防牛皮濾網）：
 * 1. 紅燈淘汰：跌破均價轉弱 / 乖離 > 2.2% 禁止追高
 * 2. 四大進場劇本（判定順序 A → C → D → B）：
 *    - 劇本 A（開低洗盤翻紅＋站穩昨收）：open < prevClose && currentPrice > prevClose && currentPrice >= vwap，停損 = Math.min(prevClose, vwap)，加分 +20
 *    - 劇本 C（逆勢強勢動能・咬一口就跑，觀察模式）：前日強勢（dayChangePct >= 3，或 >= 1.5 且昨收距昨高 1% 內）
 *      && 開盤不弱（open >= prevClose * 0.995）&& 站上均價往上攻（currentPrice >= vwap && currentPrice > open）
 *      && 爆量（estVolRatio >= 2.0）；停利固定 +1.5%、停損 = max(vwap, 現價 * 0.992)，加分 +18。
 *      動能開盤 1–5 分鐘就衝，C 不綁 09:10 解鎖：評估被呼叫、條件成立就立即顯示觀察訊號與觸發價。
 *    - 劇本 D（衝高回落／開低走低放空・咬一口就跑，觀察模式）：爆量（estVolRatio >= 2.0）
 *      && 跌破均價與開盤價（currentPrice < vwap && currentPrice < open）&& 乖離 >= -2.2%（防追殺），
 *      且 D1 早盤高點 >= 昨收 * 1.02 或 D2 開盤 < 昨收 * 0.995；回補停利固定 -1.5%、
 *      停損至少離觸發價 0.8%（max(min(vwap, 現價*1.008), 現價*1.008)），加分 +16。比照 C 即時顯示，不綁 09:10 解鎖；
 *      放空須確認券源、當天必須買回不能留倉，風險較高。
 *    - 劇本 B（開高強勢守穩均價線）：open >= prevClose && low >= open * 0.995 && bias <= 1.2%，停損 = vwap，加分 +15
 * 3. 硬性風控與防牛皮淘汰濾網：
 *    - 最大停損距離過濾：stopLossDistPct > settings.maxStopLossDistPct
 *    - 最小停損距離過濾：stopLossDistPct < settings.minStopLossDistPct（預設 0.5%，停利空間不足以覆蓋成本）
 *    - 劇本 B 預設只觀察不參與勝出鎖定（settings.scenarioBEnabled 開啟才參與）
 *    - 單筆最大虧損過濾：maxLossNtd > settings.maxLossPerTradeNtd
 *    - 當日最低振幅過濾：intradayAmpPct = ((high - low) / prevClose) * 100 < 1.8%
 *    - 動態預估量比過濾（09:05 後）：當日累積 < 500 張 或 estVolRatio < 2.0
 * 4. 依 preScore + 劇本加分 排序，只鎖定最高分第 1 名；若皆未通過則回傳 winner = null
 */
export function evaluateAt0905(
  candidates: PreMarketCandidate[],
  quotesMap: Record<string, SniperIntradayQuote>,
  settings: SniperSettings = DEFAULT_SNIPER_SETTINGS,
  elapsedMinsOverride?: number,
  marketStatus?: MarketClimateStatus | null
): SniperDecisionResult {
  let hasQuotes = false;
  const elapsedMins = Math.min(
    270,
    Math.max(1, Math.round(elapsedMinsOverride ?? getTaipeiElapsedMarketMinutes()))
  );

  // 熱門遞補（2026-12-22 回測＋使用者洞察）：盤前 Top 20 候選池，09:05 後依「開盤量能」
  // 選出實際評估的 5 檔。當沖只咬早盤一下子，不需要預測全天量比，開盤量能大就是熱。
  // 開盤量能強度 = 早盤量佔昨量%（封頂 15 分）+ 早盤成交金額億*2（封頂 10 分，顧流動性）
  // + 盤前分數/20（同熱度時盤前型態好者優先）。09:05 前維持盤前前 5，劇本 C/D 即時觸發不受影響。
  const pool = candidates.slice(0, 20);
  const openingHeatOf = (candidate: PreMarketCandidate): number => {
    const quote = quotesMap[normalizeStockCode(candidate.code)] ?? null;
    const vol = quote?.volumeLots;
    if (candidate.prevVolumeLots <= 0 || vol === null || vol === undefined || !Number.isFinite(vol)) {
      return -1;
    }
    const earlySharePct = (vol / candidate.prevVolumeLots) * 100;
    const price = quote?.currentPrice ?? candidate.prevClose;
    const earlyAmountBillion = (vol * 1000 * price) / 1e8;
    return (
      Math.min(earlySharePct, 15) +
      Math.min(earlyAmountBillion * 2, 10) +
      candidate.preScore / 20
    );
  };
  let activeCandidates = pool.slice(0, 5);
  const hotPoolRefillActive = elapsedMins >= 5 && pool.length > 5;
  if (hotPoolRefillActive) {
    activeCandidates = [...pool]
      .sort((a, b) => openingHeatOf(b) - openingHeatOf(a))
      .slice(0, 5);
  }
  const activeCodes = new Set(activeCandidates.map((c) => normalizeStockCode(c.code)));
  const preTop5Codes = new Set(pool.slice(0, 5).map((c) => normalizeStockCode(c.code)));
  const hotPoolPromoted: HotPoolChange[] = hotPoolRefillActive
    ? activeCandidates
        .filter((c) => !preTop5Codes.has(normalizeStockCode(c.code)))
        .map((c) => ({
          code: c.code,
          name: c.name,
          rank: c.rank,
          reason: '開盤量能強遞補進 Top 5',
        }))
    : [];
  const hotPoolDisplaced: HotPoolChange[] = hotPoolRefillActive
    ? pool
        .slice(0, 5)
        .filter((c) => !activeCodes.has(normalizeStockCode(c.code)))
        .map((c) => {
          const quote = quotesMap[normalizeStockCode(c.code)] ?? null;
          const hasVolume =
            quote?.volumeLots !== null &&
            quote?.volumeLots !== undefined &&
            Number.isFinite(quote.volumeLots);
          return {
            code: c.code,
            name: c.name,
            rank: c.rank,
            reason: hasVolume ? '開盤量能不足被擠掉' : '無即時報價／量能不足被擠掉',
          };
        })
    : [];

  const prelim: EvaluatedSniperCandidate[] = activeCandidates.map((candidate) => {
    const code = normalizeStockCode(candidate.code);
    const quote = quotesMap[code] ?? null;

    const currentVolLots =
      quote?.volumeLots !== null &&
      quote?.volumeLots !== undefined &&
      Number.isFinite(quote.volumeLots)
        ? quote.volumeLots
        : null;

    const earlyVolRatioPct =
      candidate.prevVolumeLots > 0 && currentVolLots !== null
        ? Number(((currentVolLots / candidate.prevVolumeLots) * 100).toFixed(1))
        : null;

    const estVolRatio =
      candidate.prevVolumeLots > 0 && currentVolLots !== null
        ? Number((((currentVolLots / elapsedMins) * 270) / candidate.prevVolumeLots).toFixed(2))
        : null;

    const refPrevClose =
      candidate.prevClose > 0 ? candidate.prevClose : (quote?.prevClose ?? quote?.open ?? 0);

    const intradayAmpPct =
      quote?.high !== null &&
      quote?.high !== undefined &&
      quote?.low !== null &&
      quote?.low !== undefined &&
      refPrevClose > 0
        ? Number((((quote.high - quote.low) / refPrevClose) * 100).toFixed(2))
        : null;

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
        biasRadar: null,
        earlyVolRatioPct,
        estVolRatio,
        intradayAmpPct,
        stopLossDistPct: null,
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
    const high = quote.high;
    const prevClose = refPrevClose > 0 ? refPrevClose : open;
    const bias = (currentPrice - vwap) / vwap;
    const biasPct = Number((bias * 100).toFixed(2));

    // 劇本 D 前置判定（須在「跌破均價淘汰」紅燈之前，否則放空訊號會被紅燈擋掉）：
    // 爆量 + 跌破均價與開盤價 + 乖離 >= -2.2% 防追殺，且 D1 衝高回落或 D2 開低走低
    const volBurst = estVolRatio !== null && estVolRatio >= MIN_EST_VOL_RATIO;
    const scenarioDType: 'D1' | 'D2' | null =
      volBurst &&
      currentPrice < vwap &&
      currentPrice < open &&
      biasPct >= -SCENARIO_D_MAX_NEGATIVE_BIAS_PCT
        ? high !== null && high >= prevClose * 1.02
          ? 'D1'
          : open < prevClose * 0.995
            ? 'D2'
            : null
        : null;

    // 劇本 C 均價附近觀察前置判定（2026-12-24）：前日強勢＋開盤不弱＋爆量＋現價在開盤上方，
    // 跌破均價但乖離在 -0.3% 內不直接淘汰，改標「均價附近觀察」未站穩；
    // 乖離 < -0.3% 維持淘汰。依據：對照組跌破均價被擋後大漲 3 筆、擋對 1 筆。
    const prevDayStrong =
      candidate.dayChangePct >= 3 ||
      (candidate.dayChangePct >= 1.5 &&
        candidate.prevHigh > 0 &&
        (candidate.prevHigh - prevClose) / prevClose <= 0.01);
    const scenarioCNearVwap =
      prevDayStrong &&
      open >= prevClose * 0.995 &&
      currentPrice < vwap &&
      biasPct >= -SCENARIO_C_NEAR_VWAP_TOLERANCE_PCT &&
      currentPrice > open &&
      volBurst;

    // 1. 紅燈淘汰（符合劇本 D 放空或劇本 C 均價附近觀察者豁免跌破均價淘汰）
    if (currentPrice < vwap && !scenarioDType && !scenarioCNearVwap) {
      return {
        candidate,
        quote,
        status: 'eliminated',
        badgeText: '❌ 跌破均價淘汰',
        reason: `跌破均價轉弱（現價 ${currentPrice} < 均價 ${vwap}）`,
        biasPct,
        biasRadar: null,
        earlyVolRatioPct,
        estVolRatio,
        intradayAmpPct,
        stopLossDistPct: null,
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
        biasRadar: null,
        earlyVolRatioPct,
        estVolRatio,
        intradayAmpPct,
        stopLossDistPct: null,
        scenarioId: null,
        scenarioName: null,
        bonusScore: 0,
        totalScore: candidate.preScore,
        entryRange: null,
        riskCalc: null,
      };
    }

    // 2. 四大進場劇本（判定順序 A → C → D → B；做多動能與放空條件互斥）
    let scenarioId: SniperScenarioId | null = null;
    let scenarioName: string | null = null;
    let stopLoss = 0;
    let bonusScore = 0;

    // 劇本 C 前置條件：前日強勢 + 開盤不弱 + 站上均價往上攻 + 爆量（缺一不可）
    // 爆量用 estVolRatio >= MIN_EST_VOL_RATIO（2.0x）判定，earlyVolRatioPct 一併顯示供參考；
    // 乖離 > 2.2% 已在上方紅燈淘汰，C 不會追到山頂。
    const scenarioC =
      prevDayStrong &&
      open >= prevClose * 0.995 &&
      (currentPrice >= vwap || scenarioCNearVwap) &&
      currentPrice > open &&
      estVolRatio !== null &&
      estVolRatio >= MIN_EST_VOL_RATIO;

    // 劇本 A：開低洗盤翻紅＋站穩昨收
    if (open < prevClose && currentPrice > prevClose && currentPrice >= vwap) {
      scenarioId = 'A';
      scenarioName = '劇本 A｜開低洗盤翻紅＋站穩昨收';
      stopLoss = Math.min(prevClose, vwap);
      bonusScore = 20;
    }
    // 劇本 C：逆勢強勢動能・咬一口就跑（觀察模式，不參與勝出鎖定）
    else if (scenarioC) {
      scenarioId = 'C';
      scenarioName = scenarioCNearVwap
        ? '劇本 C｜均價附近觀察（未站穩）・咬一口就跑'
        : '劇本 C｜逆勢強勢動能・咬一口就跑';
      // 均價附近觀察時均價在現價上方，不能當停損，改用現價 -0.8%
      stopLoss = scenarioCNearVwap
        ? currentPrice * (1 - SCENARIO_C_MAX_STOP_DIST_PCT / 100)
        : Math.max(vwap, currentPrice * (1 - SCENARIO_C_MAX_STOP_DIST_PCT / 100));
      bonusScore = 18;
    }
    // 劇本 D：衝高回落／開低走低放空・咬一口就跑（觀察模式，不參與勝出鎖定）
    else if (scenarioDType) {
      scenarioId = 'D';
      scenarioName =
        scenarioDType === 'D1'
          ? '劇本 D｜衝高回落放空・咬一口就跑'
          : '劇本 D｜開低走低放空・咬一口就跑';
      // 停損至少離觸發價 0.8%（2026-12-24）：原本 min(均價, 現價*1.008) 太貼均價易被掃
      // （華邦電停損距 0.70%、資通 0.21%），改確保距離 >= 0.8%
      const minStopLoss = currentPrice * (1 + SCENARIO_D_MAX_STOP_DIST_PCT / 100);
      stopLoss = Math.max(Math.min(vwap, minStopLoss), minStopLoss);
      // tick 取整可能把距離吃回 0.8% 以下（如 100.598 取整 100.5），補到取整後仍 >= 0.8%
      while (roundTwStockPrice(stopLoss) < minStopLoss) {
        stopLoss += 0.05;
      }
      bonusScore = 16;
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
        biasRadar: null,
        earlyVolRatioPct,
        estVolRatio,
        intradayAmpPct,
        stopLossDistPct: null,
        scenarioId: null,
        scenarioName: null,
        bonusScore: 0,
        totalScore: candidate.preScore,
        entryRange: null,
        riskCalc: null,
      };
    }

    // 計算風報比與硬性實戰風控濾網
    // 劇本 C：停利固定 +1.5% 快速出場；進場區間現價 -0.3%～現價，現價即不追價上限
    // 劇本 D：回補停利固定 -1.5%；放空區間現價～現價 +0.3%，低於現價 -0.3% 不追殺
    const riskCalc =
      scenarioId === 'C'
        ? calculateDaytradeRisk(
            currentPrice,
            stopLoss,
            settings.feeDiscount,
            currentPrice * (1 + SCENARIO_C_TAKE_PROFIT_PCT / 100)
          )
        : scenarioId === 'D'
          ? calculateDaytradeRisk(
              currentPrice,
              stopLoss,
              settings.feeDiscount,
              currentPrice * (1 - SCENARIO_D_TAKE_PROFIT_PCT / 100),
              'short'
            )
          : calculateDaytradeRisk(currentPrice, stopLoss, settings.feeDiscount);
    const stopLossDistPct = riskCalc.stopLossDistPct;
    // 乖離雷達是做多視角（貼近均價承接），劇本 D 放空不適用，避免誤導標籤
    const biasRadar = scenarioId === 'D' ? null : evaluateBiasRadar(currentPrice, vwap);
    const scenarioEntryRange =
      scenarioId === 'C'
        ? {
            low: roundTwStockPrice(currentPrice * 0.997),
            high: roundTwStockPrice(currentPrice),
          }
        : scenarioId === 'D'
          ? {
              low: roundTwStockPrice(currentPrice),
              high: roundTwStockPrice(currentPrice * 1.003),
            }
          : null;

    // 硬性濾網 1a：最小停損距離過濾（停損貼均價太近，停利目標太小、被成本吃掉）
    if (scenarioId !== 'C' && scenarioId !== 'D' && stopLossDistPct < settings.minStopLossDistPct) {
      return {
        candidate,
        quote,
        status: 'eliminated',
        badgeText: '❌ 停損距離過小',
        reason: `停損距離過小（${stopLossDistPct.toFixed(2)}% < ${settings.minStopLossDistPct.toFixed(2)}%），停利空間不足以覆蓋成本`,
        biasPct,
        biasRadar,
        earlyVolRatioPct,
        estVolRatio,
        intradayAmpPct,
        stopLossDistPct,
        scenarioId,
        scenarioName,
        bonusScore: 0,
        totalScore: candidate.preScore,
        entryRange: null,
        riskCalc,
      };
    }

    // 硬性濾網 1b：最大停損距離過濾
    if (stopLossDistPct > settings.maxStopLossDistPct) {
      return {
        candidate,
        quote,
        status: 'eliminated',
        badgeText: '❌ 停損距離過大',
        reason: `停損距離過大（${stopLossDistPct.toFixed(2)}%），錯過起漲點`,
        biasPct,
        biasRadar,
        earlyVolRatioPct,
        estVolRatio,
        intradayAmpPct,
        stopLossDistPct,
        scenarioId,
        scenarioName,
        bonusScore: 0,
        totalScore: candidate.preScore,
        entryRange: null,
        riskCalc,
      };
    }

    // 硬性濾網 2：單筆最大虧損過濾
    if (riskCalc.maxLossNtd > settings.maxLossPerTradeNtd) {
      return {
        candidate,
        quote,
        status: 'eliminated',
        badgeText: '❌ 單筆風險超標',
        reason: `單筆風險超標（-NT$ ${riskCalc.maxLossNtd.toLocaleString('zh-TW')}）`,
        biasPct,
        biasRadar,
        earlyVolRatioPct,
        estVolRatio,
        intradayAmpPct,
        stopLossDistPct,
        scenarioId,
        scenarioName,
        bonusScore: 0,
        totalScore: candidate.preScore,
        entryRange: null,
        riskCalc,
      };
    }

    // 硬性濾網 3：當日最低振幅過濾（防牛皮無肉可吃）
    if (scenarioId !== 'C' && scenarioId !== 'D' && intradayAmpPct !== null && intradayAmpPct < MIN_INTRADAY_AMPLITUDE_PCT) {
      return {
        candidate,
        quote,
        status: 'eliminated',
        badgeText: '❌ 振幅過小',
        reason: `股性牛皮・振幅過小（${intradayAmpPct.toFixed(2)}%），無當沖肉可吃`,
        biasPct,
        biasRadar,
        earlyVolRatioPct,
        estVolRatio,
        intradayAmpPct,
        stopLossDistPct,
        scenarioId,
        scenarioName,
        bonusScore: 0,
        totalScore: candidate.preScore,
        entryRange: null,
        riskCalc,
      };
    }

    // 硬性濾網 4：動態預估量比與 500 張最低量過濾（09:05 後防量縮假突破）
    if (elapsedMins >= 5) {
      const belowMinLots = currentVolLots !== null && currentVolLots < MIN_INTRADAY_VOLUME_LOTS;
      const belowEstRatio = estVolRatio !== null && estVolRatio < MIN_EST_VOL_RATIO;
      if (belowMinLots || belowEstRatio) {
        const reason =
          estVolRatio !== null
            ? belowMinLots
              ? `量能萎縮（累積僅 ${Math.round(currentVolLots ?? 0)} 張，預估量為昨量 ${estVolRatio.toFixed(2)} 倍）`
              : `量能萎縮（預估量為昨量 ${estVolRatio.toFixed(2)} 倍）`
            : `量能萎縮（當日累積僅 ${Math.round(currentVolLots ?? 0)} 張 < ${MIN_INTRADAY_VOLUME_LOTS} 張）`;
        return {
          candidate,
          quote,
          status: 'eliminated',
          badgeText: '❌ 量能萎縮',
          reason,
          biasPct,
          biasRadar,
          earlyVolRatioPct,
          estVolRatio,
          intradayAmpPct,
          stopLossDistPct,
          scenarioId,
          scenarioName,
          bonusScore: 0,
          totalScore: candidate.preScore,
          entryRange: null,
          riskCalc,
        };
      }
    }

    const totalScore = Number((candidate.preScore + bonusScore).toFixed(1));

    // 劇本 C 觀察模式：通過風控也只顯示觀察訊號、不參與勝出鎖定（累積樣本驗證中），
    // 不影響劇本 A 鎖定與逆風硬鎖定；訊號即時顯示觸發價，不等 09:10 解鎖。
    if (scenarioId === 'C') {
      const tailwindCandidate = !scenarioCNearVwap && marketStatus === 'tailwind';
      return {
        candidate,
        quote,
        status: 'watching',
        badgeText: scenarioCNearVwap
          ? '👀 劇本 C 均價附近觀察｜未站穩均價・咬一口就跑'
          : tailwindCandidate
            ? '👀 劇本 C 觀察記錄｜勝率驗證中・不當正式候選'
            : '👀 劇本 C 觀察中｜逆勢強勢動能・咬一口就跑',
        reason:
          `觸發價 ${roundTwStockPrice(currentPrice)}（前日 ${candidate.dayChangePct >= 0 ? '+' : ''}${candidate.dayChangePct.toFixed(2)}%｜預估量比 ${estVolRatio?.toFixed(2) ?? '—'}x` +
          `${earlyVolRatioPct !== null ? `｜早盤量佔昨量 ${earlyVolRatioPct.toFixed(1)}%` : ''}｜總分 ${totalScore}）。` +
          (scenarioCNearVwap
            ? `現價跌破均價 ${vwap} 但乖離 ${biasPct.toFixed(2)}% 在 -0.3% 內，未站穩、僅均價附近觀察，站回均價才算轉強。`
            : '') +
          `進場區間 ${scenarioEntryRange?.low} ~ ${scenarioEntryRange?.high}（不追價上限 ${scenarioEntryRange?.high}），` +
          `停利 ${riskCalc.takeProfit}（+1.5% 就走，扣成本淨利約 +NT$ ${riskCalc.estNetProfitNtd.toLocaleString('zh-TW')}/張），` +
          `停損 ${riskCalc.stopLoss}（${scenarioCNearVwap ? '現價 -0.8%' : '跌破均價就走'}），20 分鐘沒續攻就走。` +
          (tailwindCandidate
            ? '大盤順風且劇本 C 條件全過，但 C 已降級只記錄驗證（60天回測勝率32%），不當正式候選推薦。'
            : '觀察模式不參與鎖定，累積樣本驗證中。'),
        biasPct,
        biasRadar,
        earlyVolRatioPct,
        estVolRatio,
        intradayAmpPct,
        stopLossDistPct,
        scenarioId,
        scenarioName,
        bonusScore,
        totalScore,
        entryRange: scenarioEntryRange,
        riskCalc,
        nearVwapWatch: scenarioCNearVwap,
        scenarioCTailwindCandidate: tailwindCandidate,
      };
    }

    // 劇本 D 觀察模式：通過風控也只顯示放空觀察訊號、不參與勝出鎖定（累積樣本驗證中），
    // 不影響劇本 A/C 與逆風硬鎖定；訊號即時顯示觸發價，不等 09:10 解鎖。放空風險較高。
    if (scenarioId === 'D') {
      const nearDayLow = low > 0 && currentPrice <= low * 1.003;
      const openingPatternApprox = classifyOpeningPatternApprox(currentPrice, open, vwap);
      const dbestCandidate = isDbestCandidate({
        scenarioId,
        elapsedMins,
        estVolRatio,
        openingPatternApprox,
      });
      return {
        candidate,
        quote,
        status: 'watching',
        badgeText: dbestCandidate
          ? '⭐ D最佳候選觀察｜殺下續跌＋量比>=12・只標記驗證'
          : scenarioDType === 'D1'
            ? '👀 劇本 D 觀察中｜衝高回落放空・咬一口就跑'
            : '👀 劇本 D 觀察中｜開低走低放空・咬一口就跑',
        reason:
          `觸發價 ${roundTwStockPrice(currentPrice)}（早盤高 ${high ?? '—'}｜均價 ${vwap}｜乖離 ${biasPct.toFixed(2)}%｜預估量比 ${estVolRatio?.toFixed(2) ?? '—'}x` +
          `${earlyVolRatioPct !== null ? `｜早盤量佔昨量 ${earlyVolRatioPct.toFixed(1)}%` : ''}｜總分 ${totalScore}）。` +
          `放空區間 ${scenarioEntryRange?.low} ~ ${scenarioEntryRange?.high}（低於 ${roundTwStockPrice(currentPrice * 0.997)} 不追殺），` +
          `回補停利 ${riskCalc.takeProfit}（跌 1.5% 就回補，扣成本淨利約 +NT$ ${riskCalc.estNetProfitNtd.toLocaleString('zh-TW')}/張），` +
          `停損 ${riskCalc.stopLoss}（停損距至少 0.8%，最大虧損約 -NT$ ${riskCalc.maxLossNtd.toLocaleString('zh-TW')}/張），` +
          `20 分鐘沒續跌就回補。當天必須買回不能留倉、需先確認券源。` +
          `${nearDayLow ? '⚠ 現價已接近當日低點，追殺容易被反彈巴，宜等反彈再評估。' : ''}` +
          (dbestCandidate
            ? `⭐ 符合 D 最佳候選標記（09:15 前觸發、量比 >= 12、開盤殺下續跌近似型態），另記停利 2.5%／停損 1.0%／60 分鐘假設口徑供盤後判定；回測 78 筆期望值 +0.20%/筆但未實盤驗證、布林 %B 未知，只標記觀察不當進場指令。`
            : '') +
          `觀察模式不參與鎖定，累積樣本驗證中，放空風險較高。`,
        biasPct,
        biasRadar,
        earlyVolRatioPct,
        estVolRatio,
        intradayAmpPct,
        stopLossDistPct,
        scenarioId,
        scenarioName,
        bonusScore,
        totalScore,
        entryRange: scenarioEntryRange,
        riskCalc,
        openingPatternApprox,
        dbestCandidate,
      };
    }

    // 劇本 B 降級觀察：通過所有風控但預設不參與勝出鎖定（回測勝率僅 10%），
    // 保留完整價位供觀察；到風控設定開啟 scenarioBEnabled 後才恢復參與。
    if (scenarioId === 'B' && !settings.scenarioBEnabled) {
      return {
        candidate,
        quote,
        status: 'watching',
        badgeText: '👀 劇本 B 觀察中',
        reason: `符合${scenarioName}，但劇本 B 目前為觀察模式、不參與勝出鎖定（總分 ${totalScore}｜停損距 ${stopLossDistPct.toFixed(2)}%）`,
        biasPct,
        biasRadar,
        earlyVolRatioPct,
        estVolRatio,
        intradayAmpPct,
        stopLossDistPct,
        scenarioId,
        scenarioName,
        bonusScore,
        totalScore,
        entryRange: biasRadar?.entryRange ?? null,
        riskCalc,
      };
    }

    return {
      candidate,
      quote,
      status: 'runner_up',
      badgeText: '⏸️ 備選（分數次之）',
      reason: `符合${scenarioName}（總分 ${totalScore}｜停損距 ${stopLossDistPct.toFixed(2)}%）`,
      biasPct,
      biasRadar,
      earlyVolRatioPct,
      estVolRatio,
      intradayAmpPct,
      stopLossDistPct,
      scenarioId,
      scenarioName,
      bonusScore,
      totalScore,
      entryRange: biasRadar?.entryRange ?? null,
      riskCalc,
    };
  });

  // 4. 選出總分最高第 1 名作為唯一鎖定標的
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
    hotPoolRefillActive,
    hotPoolPromoted,
    hotPoolDisplaced,
  };
}

/**
 * 模擬 09:05 測試模式 (Demo Mode) Top 5 擬真資料（皆 <= 200 元，涵蓋各項風控濾網）：
 * - #1 緯創 (114元)：劇本 A 達標，停損距 1.32%，最大虧損約 1,800 元，量能比 14.2% → ✅ 勝出鎖定
 * - #2 合勤控（模擬）(44.65元)：前日 +7.46%、開平盤逆勢爆量衝 → 👀 劇本 C 觀察中（咬一口就跑）
 * - #3 長榮 (188元)：劇本 A 但停損距離 2.66% > 2.0% → ❌ 停損距離過大
 * - #4 英業達 (54.5元)：劇本 B 但早盤量能僅佔昨量 4.6% < 8.0% → ❌ 早盤量能不足
 * - #5 台玻（模擬）(56.9元)：早盤衝 60.5 後跌破均價與開盤價、爆量 → 👀 劇本 D 觀察中（衝高回落放空）
 */
export function getDemoSniperData(): {
  scanDate: string;
  scanTime: string;
  totalQualified: number;
  candidates: PreMarketCandidate[];
  quotes: Record<string, SniperIntradayQuote>;
  marketClimate: MarketClimateInfo;
} {
  const candidates: PreMarketCandidate[] = [
    {
      rank: 1,
      market: 'TSE',
      marketLabel: '上市',
      code: '3231',
      name: '緯創',
      preScore: 95,
      prevClose: 112.5,
      prevHigh: 114.0,
      prevLow: 110.0,
      dayChangePct: 3.21,
      amountBillion: 62.4,
      prevVolumeLots: 55200,
    },
    {
      // 模擬標的：重演 2026-12-15 合勤控逆勢強勢動能情境（劇本 C 觀察）
      rank: 2,
      market: 'TSE',
      marketLabel: '上市',
      code: '3704',
      name: '合勤控（模擬）',
      preScore: 92,
      prevClose: 43.2,
      prevHigh: 43.8,
      prevLow: 40.55,
      dayChangePct: 7.46,
      amountBillion: 12.2,
      prevVolumeLots: 28654,
    },
    {
      rank: 3,
      market: 'TSE',
      marketLabel: '上市',
      code: '2603',
      name: '長榮',
      preScore: 90,
      prevClose: 183.0,
      prevHigh: 185.0,
      prevLow: 179.0,
      dayChangePct: 2.81,
      amountBillion: 71.2,
      prevVolumeLots: 38900,
    },
    {
      rank: 4,
      market: 'TSE',
      marketLabel: '上市',
      code: '2356',
      name: '英業達',
      preScore: 88,
      prevClose: 53.8,
      prevHigh: 54.4,
      prevLow: 52.6,
      dayChangePct: 2.48,
      amountBillion: 28.5,
      prevVolumeLots: 53000,
    },
    {
      // 模擬標的：重演 2026-12-15 台玻早盤衝高回落情境（劇本 D1 放空觀察）
      rank: 5,
      market: 'TSE',
      marketLabel: '上市',
      code: '1802',
      name: '台玻（模擬）',
      preScore: 86,
      prevClose: 57.8,
      prevHigh: 59.9,
      prevLow: 57.5,
      dayChangePct: -3.5,
      amountBillion: 68.0,
      prevVolumeLots: 120000,
    },
  ];

  const quotes: Record<string, SniperIntradayQuote> = {
    // #1 緯創：開低 111.5 < 昨收 112.5，現價 114.0 > 昨收，vwap 113.0，振幅 3.11%，09:10 量 4,500 張 → 預估量比 2.20x → ✅ 勝出鎖定
    '3231': {
      code: '3231',
      open: 111.5,
      currentPrice: 114.0,
      high: 114.5,
      low: 111.0,
      vwap: 113.0,
      isApproxVwap: false,
      volumeLots: 4500,
      changePct: 1.33,
      prevClose: 112.5,
    },
    // #2 合勤控（模擬）：開平盤 43.2、前日 +7.46%、現價 44.65 站上均價 44.0 往上攻、量 6,000 張預估量比 >5x → 👀 劇本 C 觀察中
    '3704': {
      code: '3704',
      open: 43.2,
      currentPrice: 44.65,
      high: 44.8,
      low: 43.0,
      vwap: 44.0,
      isApproxVwap: false,
      volumeLots: 6000,
      changePct: 3.36,
      prevClose: 43.2,
    },
    // #3 長榮：開低 182.0 < 昨收 183.0，急拉現價 188.0，stopLoss = 183.0 → 停損距 2.66% (> 2.0% 淘汰)
    '2603': {
      code: '2603',
      open: 182.0,
      currentPrice: 188.0,
      high: 188.5,
      low: 181.5,
      vwap: 185.0,
      isApproxVwap: false,
      volumeLots: 2800,
      changePct: 2.73,
      prevClose: 183.0,
    },
    // #4 英業達：開高 54.0 >= 昨收 53.8，但最高 54.6 / 最低 53.9 → 當日振幅僅 1.30% (< 1.8% 股性牛皮淘汰)
    '2356': {
      code: '2356',
      open: 54.0,
      currentPrice: 54.5,
      high: 54.6,
      low: 53.9,
      vwap: 54.1,
      isApproxVwap: false,
      volumeLots: 2440,
      changePct: 1.3,
      prevClose: 53.8,
    },
    // #5 台玻（模擬）：開 57.0、早盤衝 60.5（>= 昨收 57.8 * 1.02）、現價 56.9 跌破均價 57.95 與開盤價、
    // 乖離 -1.81%（防追殺線內）、量 15,000 張預估量比 >3x → 👀 劇本 D1 衝高回落放空觀察中
    '1802': {
      code: '1802',
      open: 57.0,
      currentPrice: 56.9,
      high: 60.5,
      low: 56.45,
      vwap: 57.95,
      isApproxVwap: false,
      volumeLots: 15000,
      changePct: -1.56,
      prevClose: 57.8,
    },
  };

  return {
    scanDate: getTaipeiDateKey(),
    scanTime: '模擬 09:10 盤前掃描',
    totalQualified: 112,
    candidates,
    quotes,
    marketClimate: classifyMarketClimate('IX0001', 23185.4, 0.42),
  };
}
