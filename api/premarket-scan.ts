interface VercelRequest {
  query: Record<string, string | string[] | undefined>;
}

interface VercelResponse {
  status: (code: number) => VercelResponse;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
}

interface RawDailyRow {
  market: '上市' | '上櫃';
  code: string;
  name: string;
  open: number;
  high: number;
  low: number;
  close: number;
  change: number | null;
  tradeValue: number;
  prevVolumeLots: number;
}

interface ScoredCandidate {
  market: '上市' | '上櫃';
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

const TWSE_STOCK_DAY_ALL_URL = 'https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL';
const TPEX_DAILY_CLOSE_URL =
  'https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes';

const FOUR_DIGIT_CODE_RE = /^\d{4}$/;
const MIN_PRICE = 15;
const DEFAULT_MAX_PRICE = 200;
const MIN_TRADE_VALUE = 500_000_000; // 5 億元
const MIN_PREV_VOLUME_LOTS = 3000; // 昨日成交張數 >= 3,000 張（過濾無量股）
const MIN_PREV_AMPLITUDE_PCT = 3.5; // 昨日日內振幅 >= 3.5%（聚焦波動足夠的活潑標的，過濾牛皮股）
const POOL_SIZE = 20; // 盤前候選池 20 檔，09:05 再依今日早盤量能遞補出熱門 Top 5（2026-12-22 回測：6-20 名品質不輸前 5）
const MAX_LIMIT = 200; // limit 參數上限（盤後學習用全部名單，2026-12-28）

// limit=all 回全部符合條件名單；limit=N 回前 N 檔；未帶維持預設 20，不影響現有畫面
function parseLimitQuery(raw: string | string[] | undefined): number {
  const text = Array.isArray(raw) ? raw[0] : raw;
  if (!text) return POOL_SIZE;
  if (text.trim().toLowerCase() === 'all') return MAX_LIMIT;
  const num = Number(text);
  if (!Number.isFinite(num) || num <= 0) return POOL_SIZE;
  return Math.min(Math.floor(num), MAX_LIMIT);
}

function parseNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/,/g, '').replace(/^\+/, '').trim();
  if (!cleaned || cleaned === '--' || cleaned === '---' || cleaned === 'X' || cleaned === 'N/A') {
    return null;
  }
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function parseChange(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw !== 'string') return null;
  // TWSE/TPEx 可能帶 "+1.50", "-2.00", "X0.00" (除權息無漲跌)
  const trimmed = raw.replace(/,/g, '').trim();
  if (!trimmed || trimmed.startsWith('X') || trimmed === '--' || trimmed === '---') {
    return null;
  }
  const num = Number(trimmed.replace(/^\+/, ''));
  return Number.isFinite(num) ? num : null;
}

function parseMaxPriceQuery(raw: string | string[] | undefined): number | null {
  const token = Array.isArray(raw) ? raw[0] : raw;
  if (token === undefined || token === null || String(token).trim() === '') {
    return DEFAULT_MAX_PRICE;
  }
  const parsed = Number(String(token).trim());
  if (!Number.isFinite(parsed)) {
    return DEFAULT_MAX_PRICE;
  }
  // 傳 0 或負數代表不限股價上限
  if (parsed <= 0) {
    return null;
  }
  return parsed;
}

function formatTaipeiDateTime(now: Date = new Date()): { scanDate: string; scanTime: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const get = (type: string, fallback = '00') =>
    parts.find((p) => p.type === type)?.value ?? fallback;

  const year = get('year', '2026');
  const month = get('month', '01');
  const day = get('day', '01');
  const rawHour = get('hour', '00');
  const hour = rawHour === '24' ? '00' : rawHour;
  const minute = get('minute', '00');
  const second = get('second', '00');

  const scanDate = `${year}-${month}-${day}`;
  const scanTime = `${scanDate} ${hour}:${minute}:${second}`;
  return { scanDate, scanTime };
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 8000): Promise<unknown> {
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'User-Agent': 'tw-stock-smart-monitor/1.0',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${url}`);
  }
  return await res.json();
}

async function fetchTwseDailyRows(): Promise<RawDailyRow[]> {
  const data = await fetchJsonWithTimeout(TWSE_STOCK_DAY_ALL_URL);
  if (!Array.isArray(data)) return [];

  const rows: RawDailyRow[] = [];
  for (const item of data as Array<Record<string, unknown>>) {
    const code = String(item.Code ?? '').trim();
    if (!FOUR_DIGIT_CODE_RE.test(code)) continue;

    const name = String(item.Name ?? '').trim() || code;
    const open = parseNumber(item.OpeningPrice);
    const high = parseNumber(item.HighestPrice);
    const low = parseNumber(item.LowestPrice);
    const close = parseNumber(item.ClosingPrice);
    const tradeValue = parseNumber(item.TradeValue);
    const tradeVolumeShares = parseNumber(item.TradeVolume);
    const change = parseChange(item.Change);

    if (
      open === null ||
      high === null ||
      low === null ||
      close === null ||
      tradeValue === null
    ) {
      continue;
    }

    // TWSE TradeVolume 單位為「股」，統一除以 1000 取整數換算為「張」
    const prevVolumeLots =
      tradeVolumeShares !== null && tradeVolumeShares > 0
        ? Math.round(tradeVolumeShares / 1000)
        : 0;

    rows.push({
      market: '上市',
      code,
      name,
      open,
      high,
      low,
      close,
      change,
      tradeValue,
      prevVolumeLots,
    });
  }
  return rows;
}

async function fetchTpexDailyRows(): Promise<RawDailyRow[]> {
  const data = await fetchJsonWithTimeout(TPEX_DAILY_CLOSE_URL);
  if (!Array.isArray(data)) return [];

  const rows: RawDailyRow[] = [];
  for (const item of data as Array<Record<string, unknown>>) {
    const code = String(item.SecuritiesCompanyCode ?? '').trim();
    if (!FOUR_DIGIT_CODE_RE.test(code)) continue;

    const name = String(item.CompanyName ?? '').trim() || code;
    const open = parseNumber(item.Open);
    const high = parseNumber(item.High);
    const low = parseNumber(item.Low);
    const close = parseNumber(item.Close);
    const tradeValue = parseNumber(item.TransactionAmount);
    const tradingShares = parseNumber(item.TradingShares);
    const change = parseChange(item.Change);

    if (
      open === null ||
      high === null ||
      low === null ||
      close === null ||
      tradeValue === null
    ) {
      continue;
    }

    // TPEx TradingShares 單位為「股」，統一除以 1000 取整數換算為「張」
    const prevVolumeLots =
      tradingShares !== null && tradingShares > 0
        ? Math.round(tradingShares / 1000)
        : 0;

    rows.push({
      market: '上櫃',
      code,
      name,
      open,
      high,
      low,
      close,
      change,
      tradeValue,
      prevVolumeLots,
    });
  }
  return rows;
}

function scoreDailyRow(row: RawDailyRow, maxPrice: number | null): ScoredCandidate | null {
  const { open, high, low, close, tradeValue, change, prevVolumeLots } = row;

  // 基本流動性、資金水位與防牛皮股過濾
  if (open <= 0 || high <= 0 || low <= 0 || close <= 0) return null;
  if (high < low) return null;
  if (close < MIN_PRICE) return null;
  if (maxPrice !== null && close > maxPrice) return null;
  if (tradeValue < MIN_TRADE_VALUE) return null;
  if (prevVolumeLots < MIN_PREV_VOLUME_LOTS) return null;

  const amountBillion = tradeValue / 1e8;

  // 前一日參考收盤價（防除以零）
  const refPrevClose =
    change !== null && close - change > 0 ? close - change : open;
  if (refPrevClose <= 0) return null;

  // 昨日日內振幅 >= 3.5%（聚焦波動足夠的活潑標的，防除以零與數值異常）
  const amplitudePct = ((high - low) / refPrevClose) * 100;
  if (!Number.isFinite(amplitudePct) || amplitudePct < MIN_PREV_AMPLITUDE_PCT) return null;

  // 鉅額交易防呆：成交均價超出當日高低範圍（容忍 0.5%），代表量能含鉅額／策略投資
  // 交易而非盤面熱度（例：2026-12-21 達欣工均價 94.62 > 最高 90.8，一般交易僅約 600 張），
  // 這種假熱門直接排除，避免佔用候選池名額。
  if (prevVolumeLots > 0) {
    const avgTradePrice = tradeValue / (prevVolumeLots * 1000);
    if (avgTradePrice > high * 1.005 || avgTradePrice < low * 0.995) return null;
  }

  const dayChangePct = ((close - refPrevClose) / refPrevClose) * 100;

  // 1. 資金熱度（35 分）
  let liquidityScore = 18;
  if (amountBillion >= 20 && amountBillion <= 150) {
    liquidityScore = 35;
  } else if (amountBillion > 150) {
    liquidityScore = 30;
  } else if (amountBillion >= 10 && amountBillion < 20) {
    liquidityScore = 25;
  } else {
    liquidityScore = 18;
  }

  // 2. 收盤位階與實體紅 K 強度（35 分）
  const range = high - low;
  const closePosRatio = range > 0 ? (close - low) / range : 0.5;
  const bodyChangePct = ((close - open) / open) * 100;

  let candleScore = 8;
  if (closePosRatio >= 0.8 && bodyChangePct > 0) {
    candleScore = 35;
  } else if (closePosRatio >= 0.65) {
    candleScore = 26;
  } else if (closePosRatio >= 0.45) {
    candleScore = 16;
  } else {
    candleScore = 8;
  }

  // 3. 動能延續或蓄勢型態（20 分）
  const upperShadowRatio = range > 0 ? (high - Math.max(open, close)) / range : 0;

  let momentumScore = 8;
  if (dayChangePct >= 2 && dayChangePct <= 8.5 && upperShadowRatio < 0.3) {
    momentumScore = 20;
  } else if (Math.abs(dayChangePct) < 2 && closePosRatio >= 0.5) {
    momentumScore = 17;
  } else if (dayChangePct > 8.5) {
    momentumScore = 12;
  } else {
    momentumScore = 8;
  }

  // 4. 日內振幅健康度（10 分）
  let amplitudeScore = 4;
  if (amplitudePct >= 2.5 && amplitudePct <= 8) {
    amplitudeScore = 10;
  } else if (amplitudePct > 8) {
    amplitudeScore = 7;
  } else {
    amplitudeScore = 4;
  }

  const totalScore = liquidityScore + candleScore + momentumScore + amplitudeScore;

  return {
    market: row.market,
    code: row.code,
    name: row.name,
    preScore: totalScore,
    prevClose: Number(close.toFixed(2)),
    prevHigh: Number(high.toFixed(2)),
    prevLow: Number(low.toFixed(2)),
    dayChangePct: Number(dayChangePct.toFixed(2)),
    amountBillion: Number(amountBillion.toFixed(2)),
    prevVolumeLots,
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');

  const maxPrice = parseMaxPriceQuery(req.query.maxPrice);
  const { scanDate, scanTime } = formatTaipeiDateTime();

  const [twseResult, tpexResult] = await Promise.allSettled([
    fetchTwseDailyRows(),
    fetchTpexDailyRows(),
  ]);

  const allRows: RawDailyRow[] = [];
  if (twseResult.status === 'fulfilled') {
    allRows.push(...twseResult.value);
  }
  if (tpexResult.status === 'fulfilled') {
    allRows.push(...tpexResult.value);
  }

  if (allRows.length === 0) {
    res.status(502).json({
      status: 'error',
      scanDate,
      scanTime,
      maxPrice: maxPrice ?? 0,
      totalQualified: 0,
      message: '上市與上櫃交易所 OpenAPI 皆暫時無法取得資料，請稍後再試',
      data: [],
    });
    return;
  }

  const qualified: ScoredCandidate[] = [];
  for (const row of allRows) {
    const scored = scoreDailyRow(row, maxPrice);
    if (scored) {
      qualified.push(scored);
    }
  }

  qualified.sort((a, b) => {
    if (b.preScore !== a.preScore) return b.preScore - a.preScore;
    return b.amountBillion - a.amountBillion;
  });

  const limit = parseLimitQuery(req.query.limit);
  const top5 = qualified.slice(0, limit).map((item, idx) => ({
    rank: idx + 1,
    market: item.market,
    code: item.code,
    name: item.name,
    preScore: item.preScore,
    prevClose: item.prevClose,
    prevHigh: item.prevHigh,
    prevLow: item.prevLow,
    dayChangePct: item.dayChangePct,
    amountBillion: item.amountBillion,
    prevVolumeLots: item.prevVolumeLots,
  }));

  res.status(200).json({
    status: 'ok',
    scanDate,
    scanTime,
    maxPrice: maxPrice ?? 0,
    totalQualified: qualified.length,
    data: top5,
  });
}
