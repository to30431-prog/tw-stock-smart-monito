declare const process: {
  env: Record<string, string | undefined>;
};

interface VercelRequest {
  query: Record<string, string | string[] | undefined>;
}

interface VercelResponse {
  status: (code: number) => VercelResponse;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
}

export type RealtimeQuoteSource = 'Fugle' | 'MIS備援' | 'Yahoo備援';

export interface NormalizedRealtimeQuote {
  code: string;
  price: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  avgPrice: number | null;
  isApproxVwap: boolean;
  volumeLots: number | null;
  tradeValue: number | null;
  changePct: number | null;
  change: number | null;
  prevClose: number | null;
  isBidAskFallback: boolean;
  exchange: string;
}

interface ParsedTarget {
  code: string;
  market: 'TSE' | 'OTC' | null;
}

interface FugleBookLevel {
  price?: number;
  size?: number;
}

interface FugleQuoteResponse {
  symbol?: string;
  exchange?: string;
  market?: string;
  openPrice?: number;
  highPrice?: number;
  lowPrice?: number;
  avgPrice?: number;
  lastPrice?: number;
  closePrice?: number;
  previousClose?: number;
  referencePrice?: number;
  change?: number;
  changePercent?: number;
  total?: {
    tradeVolume?: number;
    tradeValue?: number;
  };
  lastTrade?: {
    price?: number;
    size?: number;
    time?: number;
  };
  trade?: {
    price?: number;
    size?: number;
  };
  bids?: FugleBookLevel[];
  asks?: FugleBookLevel[];
}

interface MisStockItem {
  c?: string;
  ex?: string;
  z?: string;
  b?: string;
  a?: string;
  o?: string;
  h?: string;
  l?: string;
  y?: string;
  v?: string;
}

interface MisApiResponse {
  msgArray?: MisStockItem[];
}

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        exchangeName?: string;
        regularMarketPrice?: number;
        previousClose?: number;
        chartPreviousClose?: number;
        regularMarketDayHigh?: number;
        regularMarketDayLow?: number;
        regularMarketOpen?: number;
        regularMarketVolume?: number;
      };
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
  };
}

const FETCH_TIMEOUT_MS = 4000;
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function padStockCode(raw: string): string {
  const cleaned = raw.trim().toUpperCase();
  if (/^\d+$/.test(cleaned) && cleaned.length < 4) {
    return cleaned.padStart(4, '0');
  }
  return cleaned;
}

function isIndexCode(code: string): boolean {
  return code === 'IX0001' || code === 'IX0043';
}

function toPositiveNumber(val: unknown): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return null;
  return val;
}

function toNonNegativeNumber(val: unknown): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return null;
  return val;
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  return val;
}

function parseNumericString(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/,/g, '');
  if (!trimmed || trimmed === '-' || trimmed === '--') return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

function parsePositiveString(raw: unknown): number | null {
  const num = parseNumericString(raw);
  return num !== null && num > 0 ? num : null;
}

/**
 * 備援管道（MIS / Yahoo）近似 VWAP 計算：(open + high + low + currentPrice) / 4
 * 確保回傳值 > 0 且非 NaN
 */
function calcApproxVwap(
  open: number | null,
  high: number | null,
  low: number | null,
  currentPrice: number | null
): number | null {
  if (
    open !== null &&
    open > 0 &&
    high !== null &&
    high > 0 &&
    low !== null &&
    low > 0 &&
    currentPrice !== null &&
    currentPrice > 0
  ) {
    const approx = (open + high + low + currentPrice) / 4;
    if (Number.isFinite(approx) && approx > 0) {
      return Number(approx.toFixed(2));
    }
  }

  const valid = [open, high, low, currentPrice].filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
  );
  if (valid.length === 0) return null;
  const avg = valid.reduce((sum, v) => sum + v, 0) / valid.length;
  return Number.isFinite(avg) && avg > 0 ? Number(avg.toFixed(2)) : null;
}

function computeChanges(
  price: number | null,
  prevClose: number | null,
  existingChange: number | null = null,
  existingChangePct: number | null = null
): { change: number | null; changePct: number | null } {
  let change = existingChange;
  let changePct = existingChangePct;

  if (price !== null && prevClose !== null && prevClose > 0) {
    if (change === null) {
      change = Number((price - prevClose).toFixed(2));
    }
    if (changePct === null) {
      changePct = Number((((price - prevClose) / prevClose) * 100).toFixed(2));
    }
  }

  return { change, changePct };
}

/* ============================================================================
 * 第一層（主力）：Fugle 即時報價 API
 * ========================================================================== */

type FugleSingleResult =
  | { kind: 'ok'; quote: NormalizedRealtimeQuote }
  | { kind: 'fallback'; reason: string }
  | { kind: 'empty' };

async function fetchSingleFugleQuote(
  target: ParsedTarget,
  apiKey: string
): Promise<FugleSingleResult> {
  try {
    const url = `https://api.fugle.tw/marketdata/v1.0/stock/intraday/quote/${encodeURIComponent(
      target.code
    )}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'X-API-KEY': apiKey,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (res.status === 429 || res.status >= 500 || res.status === 401 || res.status === 403) {
      return { kind: 'fallback', reason: `HTTP ${res.status}` };
    }

    if (!res.ok) {
      return { kind: 'empty' };
    }

    const data = (await res.json()) as FugleQuoteResponse;
    const exchange = String(data.exchange ?? data.market ?? target.market ?? '').toUpperCase();

    let price =
      toPositiveNumber(data.lastPrice) ??
      toPositiveNumber(data.lastTrade?.price) ??
      toPositiveNumber(data.trade?.price);
    let isBidAskFallback = false;

    const isIndex = isIndexCode(target.code);
    if (price === null && isIndex) {
      price = toPositiveNumber(data.closePrice);
    }

    if (price === null && !isIndex) {
      const bestBid = toPositiveNumber(data.bids?.[0]?.price);
      const bestAsk = toPositiveNumber(data.asks?.[0]?.price);
      price = bestBid ?? bestAsk ?? null;
      if (price !== null) {
        isBidAskFallback = true;
      }
    }

    if (price === null) {
      return { kind: 'empty' };
    }

    const prevClose =
      toPositiveNumber(data.referencePrice) ?? toPositiveNumber(data.previousClose);
    const { change, changePct } = computeChanges(
      price,
      prevClose,
      toFiniteNumber(data.change),
      toFiniteNumber(data.changePercent)
    );

    const exactAvg = toPositiveNumber(data.avgPrice);

    return {
      kind: 'ok',
      quote: {
        code: target.code,
        price: Number(price.toFixed(2)),
        open: toPositiveNumber(data.openPrice),
        high: toPositiveNumber(data.highPrice),
        low: toPositiveNumber(data.lowPrice),
        avgPrice: exactAvg,
        isApproxVwap: false,
        volumeLots: toNonNegativeNumber(data.total?.tradeVolume),
        tradeValue: toPositiveNumber(data.total?.tradeValue),
        changePct,
        change,
        prevClose,
        isBidAskFallback,
        exchange,
      },
    };
  } catch (err) {
    return {
      kind: 'fallback',
      reason: err instanceof Error ? err.message : 'Fugle timeout/network error',
    };
  }
}

async function fetchTier1Fugle(
  targets: ParsedTarget[],
  apiKey: string
): Promise<{ quotes: Record<string, NormalizedRealtimeQuote>; shouldFallback: boolean }> {
  if (!apiKey) {
    return { quotes: {}, shouldFallback: true };
  }

  const results = await Promise.all(targets.map((t) => fetchSingleFugleQuote(t, apiKey)));
  const quotes: Record<string, NormalizedRealtimeQuote> = {};
  let shouldFallback = false;

  for (const r of results) {
    if (r.kind === 'fallback') {
      shouldFallback = true;
    } else if (r.kind === 'ok') {
      quotes[r.quote.code] = r.quote;
    }
  }

  if (Object.keys(quotes).length === 0) {
    shouldFallback = true;
  }

  return { quotes, shouldFallback };
}

/* ============================================================================
 * 第二層（第一備援）：證交所 MIS 官方即時報價（單次打包請求）
 * ========================================================================== */

function buildMisExChTokens(targets: ParsedTarget[]): string[] {
  const tokens: string[] = [];
  const seen = new Set<string>();

  const pushToken = (tok: string) => {
    if (!seen.has(tok)) {
      seen.add(tok);
      tokens.push(tok);
    }
  };

  for (const t of targets) {
    if (t.code === 'IX0001') {
      pushToken('tse_t00.tw');
    } else if (t.code === 'IX0043') {
      pushToken('otc_o00.tw');
    } else if (t.market === 'TSE') {
      pushToken(`tse_${t.code}.tw`);
    } else if (t.market === 'OTC') {
      pushToken(`otc_${t.code}.tw`);
    } else {
      // 未指定市場別時，於單次請求同時打包 tse 與 otc 通道，MIS 會自動回傳有效者
      pushToken(`tse_${t.code}.tw`);
      pushToken(`otc_${t.code}.tw`);
    }
  }

  return tokens;
}

function parseFirstBidPrice(bField: unknown): number | null {
  if (typeof bField !== 'string') return null;
  const first = bField.split('_')[0];
  return parsePositiveString(first);
}

async function fetchTier2Mis(
  targets: ParsedTarget[]
): Promise<Record<string, NormalizedRealtimeQuote> | null> {
  const tokens = buildMisExChTokens(targets);
  if (tokens.length === 0) return {};

  const exCh = tokens.join('|');
  const url = `https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=${encodeURIComponent(
    exCh
  )}&json=1&delay=0&_=${Date.now()}`;

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'application/json, text/plain, */*',
        Referer: 'https://mis.twse.com.tw/stock/fibest.jsp',
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!res.ok) return null;

    const payload = (await res.json()) as MisApiResponse;
    const rows = Array.isArray(payload?.msgArray) ? payload.msgArray : [];
    if (rows.length === 0) return null;

    const targetCodes = new Set(targets.map((t) => t.code));
    const quotes: Record<string, NormalizedRealtimeQuote> = {};

    for (const item of rows) {
      const rawC = String(item.c ?? '').trim();
      if (!rawC) continue;

      let code = padStockCode(rawC);
      if (rawC.toLowerCase() === 't00') {
        code = 'IX0001';
      } else if (rawC.toLowerCase() === 'o00') {
        code = 'IX0043';
      }

      if (!targetCodes.has(code)) continue;

      const prevClose = parsePositiveString(item.y);
      const open = parsePositiveString(item.o);
      const high = parsePositiveString(item.h);
      const low = parsePositiveString(item.l);

      // z（現價）：若盤中撮合為 "-" 則依次降級取最佳買一價 b 的第一檔或昨收 y
      let price = parsePositiveString(item.z);
      let isBidAskFallback = false;

      if (price === null) {
        const bestBid = parseFirstBidPrice(item.b);
        if (bestBid !== null) {
          price = bestBid;
          isBidAskFallback = true;
        } else if (prevClose !== null) {
          price = prevClose;
          isBidAskFallback = true;
        }
      }

      if (price === null) continue;

      // MIS 的 v 欄位單位已為「張」，直接取用勿再除以 1000
      const rawVol = parseNumericString(item.v);
      const volumeLots =
        rawVol !== null && rawVol >= 0 ? Math.round(rawVol) : null;

      const { change, changePct } = computeChanges(price, prevClose);
      const approxVwap = calcApproxVwap(open, high, low, price);
      const exRaw = String(item.ex ?? '').trim().toLowerCase();
      const exchange = exRaw === 'otc' ? 'TPEX' : 'TWSE';

      // 若同一代號同時送出 tse/otc，僅在尚未收錄或新資料較完整時寫入
      if (!quotes[code] || (quotes[code].isBidAskFallback && !isBidAskFallback)) {
        quotes[code] = {
          code,
          price: Number(price.toFixed(2)),
          open,
          high,
          low,
          avgPrice: approxVwap,
          isApproxVwap: true,
          volumeLots,
          tradeValue: null,
          changePct,
          change,
          prevClose,
          isBidAskFallback,
          exchange,
        };
      }
    }

    return Object.keys(quotes).length > 0 ? quotes : null;
  } catch {
    return null;
  }
}

/* ============================================================================
 * 第三層（第二備援）：Yahoo Finance API
 * ========================================================================== */

async function fetchSingleYahooSymbol(
  code: string,
  yahooSymbol: string,
  exchange: string
): Promise<NormalizedRealtimeQuote | null> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    yahooSymbol
  )}?range=1d&interval=1d`;

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!res.ok) return null;

    const data = (await res.json()) as YahooChartResponse;
    const result = data.chart?.result?.[0];
    const meta = result?.meta;
    if (!meta) return null;

    const price = toPositiveNumber(meta.regularMarketPrice);
    if (price === null) return null;

    const prevClose =
      toPositiveNumber(meta.previousClose) ?? toPositiveNumber(meta.chartPreviousClose);
    const high = toPositiveNumber(meta.regularMarketDayHigh);
    const low = toPositiveNumber(meta.regularMarketDayLow);

    let open = toPositiveNumber(meta.regularMarketOpen);
    if (open === null) {
      const firstOpen = result?.indicators?.quote?.[0]?.open?.find(
        (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
      );
      if (firstOpen !== undefined) {
        open = firstOpen;
      }
    }

    // 單位強制防呆：Yahoo regularMarketVolume 為「股」，個股必須除以 1000 取整數轉為「張」（指數除外）
    const rawVol = toNonNegativeNumber(meta.regularMarketVolume);
    const isIndex = isIndexCode(code);
    const volumeLots =
      rawVol === null
        ? null
        : isIndex
          ? Math.round(rawVol)
          : Math.round(rawVol / 1000);

    const { change, changePct } = computeChanges(price, prevClose);
    const approxVwap = calcApproxVwap(open, high, low, price);

    return {
      code,
      price: Number(price.toFixed(2)),
      open,
      high,
      low,
      avgPrice: approxVwap,
      isApproxVwap: true,
      volumeLots,
      tradeValue: null,
      changePct,
      change,
      prevClose,
      isBidAskFallback: false,
      exchange,
    };
  } catch {
    return null;
  }
}

async function fetchYahooForTarget(target: ParsedTarget): Promise<NormalizedRealtimeQuote | null> {
  if (target.code === 'IX0001') {
    return fetchSingleYahooSymbol('IX0001', '^TWII', 'TWSE');
  }
  if (target.code === 'IX0043') {
    return fetchSingleYahooSymbol('IX0043', '^TWOII', 'TPEX');
  }
  if (target.market === 'TSE') {
    return fetchSingleYahooSymbol(target.code, `${target.code}.TW`, 'TWSE');
  }
  if (target.market === 'OTC') {
    return fetchSingleYahooSymbol(target.code, `${target.code}.TWO`, 'TPEX');
  }

  // 未指定市場別時，優先試上市 (.TW)，無資料再試上櫃 (.TWO)
  const tw = await fetchSingleYahooSymbol(target.code, `${target.code}.TW`, 'TWSE');
  if (tw) return tw;
  return fetchSingleYahooSymbol(target.code, `${target.code}.TWO`, 'TPEX');
}

async function fetchTier3Yahoo(
  targets: ParsedTarget[]
): Promise<Record<string, NormalizedRealtimeQuote>> {
  const settled = await Promise.allSettled(targets.map((t) => fetchYahooForTarget(t)));
  const quotes: Record<string, NormalizedRealtimeQuote> = {};

  for (const item of settled) {
    if (item.status === 'fulfilled' && item.value) {
      quotes[item.value.code] = item.value;
    }
  }

  return quotes;
}

/* ============================================================================
 * Vercel Serverless Handler
 * ========================================================================== */

function parseSymbolsQuery(rawSymbols: string): ParsedTarget[] {
  const parsed: ParsedTarget[] = [];
  const seen = new Set<string>();

  for (const token of rawSymbols.split(',')) {
    const trimmed = token.trim();
    if (!trimmed) continue;

    let market: 'TSE' | 'OTC' | null = null;
    let rawCode = trimmed;

    if (trimmed.includes(':')) {
      const [m, c] = trimmed.split(':');
      const mUpper = m.trim().toUpperCase();
      if (mUpper === 'TSE' || mUpper === 'TWSE' || mUpper === 'TW') {
        market = 'TSE';
      } else if (mUpper === 'OTC' || mUpper === 'TPEX' || mUpper === 'TWO') {
        market = 'OTC';
      }
      rawCode = c ?? '';
    }

    const code = padStockCode(rawCode);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    parsed.push({ code, market });
  }

  return parsed.slice(0, 40);
}

// 富果免費方案日內行情 60 次/分鐘：候選池 20 檔每 25 秒共用一份請求
// = 約 48 次/分鐘，手機＋電腦兩邊同時開也共用快取，不會被限流。
// 快取為模組層級 Map，只在同一個 Vercel instance 內有效（多 instance 時
// 各自快取，總量可能略高，但仍遠低於無快取的 240 次/分鐘）。
const CACHE_TTL_MS = 25_000;
interface CachedPayload {
  body: Record<string, unknown>;
  fetchedAt: number;
}
const payloadCache = new Map<string, CachedPayload>();
const inFlight = new Map<string, Promise<Record<string, unknown>>>();

async function fetchQuotesPayload(
  targets: ReturnType<typeof parseSymbolsQuery>
): Promise<Record<string, unknown>> {
  const updatedAt = new Date().toISOString();
  // 第一層（主力）：Fugle 即時報價 API
  const apiKey = (process.env.FUGLE_API_KEY || process.env.VITE_FUGLE_API_KEY || '').trim();
  const tier1 = await fetchTier1Fugle(targets, apiKey);
  if (!tier1.shouldFallback && Object.keys(tier1.quotes).length > 0) {
    return {
      configured: true,
      source: 'Fugle' satisfies RealtimeQuoteSource,
      updatedAt,
      quotes: tier1.quotes,
    };
  }
  // 第二層（第一備援）：證交所 MIS 官方即時報價（單次打包請求）
  const tier2Quotes = await fetchTier2Mis(targets);
  if (tier2Quotes && Object.keys(tier2Quotes).length > 0) {
    return {
      configured: true,
      source: 'MIS備援' satisfies RealtimeQuoteSource,
      updatedAt,
      quotes: tier2Quotes,
    };
  }
  // 第三層（第二備援）：Yahoo Finance API
  const tier3Quotes = await fetchTier3Yahoo(targets);
  if (Object.keys(tier3Quotes).length > 0) {
    return {
      configured: true,
      source: 'Yahoo備援' satisfies RealtimeQuoteSource,
      updatedAt,
      quotes: tier3Quotes,
    };
  }
  // 三層皆失敗時安全回傳空報價，不直接拋 500 給前端
  return { configured: false, source: 'none', updatedAt, quotes: {} };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');

  const rawSymbols = Array.isArray(req.query.symbols)
    ? req.query.symbols.join(',')
    : String(req.query.symbols ?? '');

  const targets = parseSymbolsQuery(rawSymbols);

  if (targets.length === 0) {
    res.status(200).json({
      configured: true,
      source: 'Fugle',
      updatedAt: new Date().toISOString(),
      quotes: {},
    });
    return;
  }

  const cacheKey = targets
    .map((t) => `${t.market ?? ''}:${t.code}`)
    .sort()
    .join(',');
  const now = Date.now();
  const cached = payloadCache.get(cacheKey);
  if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
    res.status(200).json({ ...cached.body, cached: true });
    return;
  }

  let pending = inFlight.get(cacheKey);
  if (!pending) {
    pending = fetchQuotesPayload(targets)
      .then((body) => {
        // 空報價不快取，下次請求立即重試
        if (body.configured) {
          payloadCache.set(cacheKey, { body, fetchedAt: Date.now() });
        }
        return body;
      })
      .finally(() => {
        inFlight.delete(cacheKey);
      });
    inFlight.set(cacheKey, pending);
  }

  const body = await pending;
  res.status(200).json({ ...body, cached: false });
}
