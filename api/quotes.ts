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

export interface NormalizedFugleQuote {
  code: string;
  price: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  avgPrice: number | null;
  volumeLots: number | null;
  tradeValue: number | null;
  changePct: number | null;
  change: number | null;
  prevClose: number | null;
  isBidAskFallback: boolean;
  exchange: string;
}

function padStockCode(raw: string): string {
  const cleaned = raw.trim().toUpperCase();
  if (/^\d+$/.test(cleaned) && cleaned.length < 4) {
    return cleaned.padStart(4, '0');
  }
  return cleaned;
}

function toPositiveNumber(val: unknown): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return null;
  return val;
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  return val;
}

async function fetchSingleFugleQuote(
  code: string,
  expectedMarket: string | null,
  apiKey: string
): Promise<NormalizedFugleQuote | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);

  try {
    const url = `https://api.fugle.tw/marketdata/v1.0/stock/intraday/quote/${encodeURIComponent(
      code
    )}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'X-API-KEY': apiKey,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (!res.ok) return null;

    const data = (await res.json()) as FugleQuoteResponse;

    // 確認市場別相容（若回傳 exchange/market 與預期一致或未指定皆接受）
    const exchange = String(data.exchange ?? data.market ?? expectedMarket ?? '').toUpperCase();

    // 1. 優先取最新成交價 lastPrice / lastTrade.price / trade.price
    let price =
      toPositiveNumber(data.lastPrice) ??
      toPositiveNumber(data.lastTrade?.price) ??
      toPositiveNumber(data.trade?.price);
    let isBidAskFallback = false;

    // 2. 若為大盤指數（IX0001 / IX0043）且盤後無 lastPrice，可取 closePrice
    const isIndex = code === 'IX0001' || code === 'IX0043';
    if (price === null && isIndex) {
      price = toPositiveNumber(data.closePrice);
    }

    // 3. 若個股撮合空窗尚無成交價，取最佳買價或最佳賣價（不硬算平均數、不誤用昨收價）
    if (price === null && !isIndex) {
      const bestBid = toPositiveNumber(data.bids?.[0]?.price);
      const bestAsk = toPositiveNumber(data.asks?.[0]?.price);
      price = bestBid ?? bestAsk ?? null;
      if (price !== null) {
        isBidAskFallback = true;
      }
    }

    if (price === null) return null;

    const prevClose =
      toPositiveNumber(data.referencePrice) ?? toPositiveNumber(data.previousClose);
    let changePct = toFiniteNumber(data.changePercent);
    let change = toFiniteNumber(data.change);

    if (prevClose !== null && prevClose > 0) {
      if (change === null) {
        change = Number((price - prevClose).toFixed(2));
      }
      if (changePct === null) {
        changePct = Number((((price - prevClose) / prevClose) * 100).toFixed(2));
      }
    }

    return {
      code,
      price: Number(price.toFixed(2)),
      open: toPositiveNumber(data.openPrice),
      high: toPositiveNumber(data.highPrice),
      low: toPositiveNumber(data.lowPrice),
      avgPrice: toPositiveNumber(data.avgPrice),
      volumeLots: toPositiveNumber(data.total?.tradeVolume),
      tradeValue: toPositiveNumber(data.total?.tradeValue),
      changePct,
      change,
      prevClose,
      isBidAskFallback,
      exchange,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// 富果免費額度保護：同組 symbols 25 秒共用快取＋in-flight 去重
// （模組層級 Map，僅同一個 Vercel instance 內有效）
const CACHE_TTL_MS = 25_000;
const payloadCache = new Map<string, { body: Record<string, unknown>; fetchedAt: number }>();
const inFlight = new Map<string, Promise<Record<string, unknown>>>();

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');

  const apiKey = (process.env.FUGLE_API_KEY || process.env.VITE_FUGLE_API_KEY || '').trim();
  if (!apiKey) {
    res.status(200).json({
      configured: false,
      source: 'none',
      quotes: {},
    });
    return;
  }

  const rawSymbols = Array.isArray(req.query.symbols)
    ? req.query.symbols.join(',')
    : String(req.query.symbols ?? '');

  // 支援 "TSE:0050,OTC:3260" 或 "0050,3260" 格式
  const parsedTargets: Array<{ code: string; market: string | null }> = [];
  const seen = new Set<string>();

  for (const token of rawSymbols.split(',')) {
    const trimmed = token.trim();
    if (!trimmed) continue;

    let market: string | null = null;
    let rawCode = trimmed;
    if (trimmed.includes(':')) {
      const [m, c] = trimmed.split(':');
      market = m.trim().toUpperCase() || null;
      rawCode = c ?? '';
    }
    const code = padStockCode(rawCode);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    parsedTargets.push({ code, market });
  }

  if (parsedTargets.length === 0) {
    res.status(200).json({
      configured: true,
      source: 'fugle',
      updatedAt: new Date().toISOString(),
      quotes: {},
    });
    return;
  }

  // 單次上限保護（避免誤傳過多代號）
  const limitedTargets = parsedTargets.slice(0, 40);

  const cacheKey = limitedTargets
    .map((t) => `${t.market ?? ''}:${t.code}`)
    .sort()
    .join(',');
  const cached = payloadCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    res.status(200).json({ ...cached.body, cached: true });
    return;
  }

  let pending = inFlight.get(cacheKey);
  if (!pending) {
    pending = (async (): Promise<Record<string, unknown>> => {
      const settled = await Promise.allSettled(
        limitedTargets.map((t) => fetchSingleFugleQuote(t.code, t.market, apiKey))
      );
      const quotes: Record<string, NormalizedFugleQuote> = {};
      for (const item of settled) {
        if (item.status === 'fulfilled' && item.value) {
          quotes[item.value.code] = item.value;
        }
      }
      const body: Record<string, unknown> = {
        configured: true,
        source: 'fugle',
        updatedAt: new Date().toISOString(),
        quotes,
      };
      if (Object.keys(quotes).length > 0) {
        payloadCache.set(cacheKey, { body, fetchedAt: Date.now() });
      }
      return body;
    })().finally(() => {
      inFlight.delete(cacheKey);
    });
    inFlight.set(cacheKey, pending);
  }

  const body = await pending;
  res.status(200).json({ ...body, cached: false });
}
