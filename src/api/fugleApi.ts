import type { WatchlistItem } from '../types';
import { normalizeStockCode } from '../utils/stockHelpers';

export interface FugleQuoteEntry {
  code: string;
  price: number | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  avgPrice?: number | null;
  volumeLots?: number | null;
  tradeValue?: number | null;
  changePct: number | null;
  change: number | null;
  prevClose: number | null;
  isBidAskFallback: boolean;
  exchange: string;
}

interface FugleQuotesApiResponse {
  configured: boolean;
  source: string;
  updatedAt?: string;
  quotes: Record<string, FugleQuoteEntry>;
}

export interface FugleMergeResult {
  configured: boolean;
  updatedCount: number;
  items: WatchlistItem[];
}

export async function fetchAndMergeFugleQuotes(
  watchlist: WatchlistItem[],
  timeoutMs = 8000
): Promise<FugleMergeResult> {
  if (watchlist.length === 0) {
    return { configured: true, updatedCount: 0, items: watchlist };
  }

  const symbolsParam = watchlist
    .map((item) => `${item.market}:${normalizeStockCode(item.code)}`)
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
      throw new Error(`Fugle proxy error (${res.status})`);
    }

    const text = await res.text();
    const data = JSON.parse(text) as FugleQuotesApiResponse;

    if (!data || !data.configured || !data.quotes) {
      return { configured: false, updatedCount: 0, items: watchlist };
    }

    let updatedCount = 0;
    const merged = watchlist.map((item) => {
      const code = normalizeStockCode(item.code);
      const q = data.quotes[code];
      if (!q || q.price === null || !Number.isFinite(q.price) || q.price <= 0) {
        return item;
      }
      updatedCount += 1;
      return {
        ...item,
        currentPrice: q.price,
        intradayOpen: q.open ?? item.intradayOpen ?? null,
        intradayHigh: q.high ?? item.intradayHigh ?? null,
        intradayLow: q.low ?? item.intradayLow ?? null,
        avgPrice: q.avgPrice ?? item.avgPrice ?? null,
        intradayVolumeLots: q.volumeLots ?? item.intradayVolumeLots ?? null,
        intradayTradeValue: q.tradeValue ?? item.intradayTradeValue ?? null,
        change: q.change ?? item.change,
        changePct: q.changePct ?? item.changePct,
      };
    });

    return {
      configured: true,
      updatedCount,
      items: merged,
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchSingleFugleQuote(
  code: string,
  market: 'TSE' | 'OTC' = 'TSE',
  timeoutMs = 6000
): Promise<FugleQuoteEntry | null> {
  const cleanCode = normalizeStockCode(code);
  if (!cleanCode) return null;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(
      `/api/quotes?symbols=${encodeURIComponent(`${market}:${cleanCode}`)}&_t=${Date.now()}`,
      {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      }
    );
    if (!res.ok) return null;

    const text = await res.text();
    const data = JSON.parse(text) as FugleQuotesApiResponse;
    if (!data || !data.configured || !data.quotes) return null;

    const q = data.quotes[cleanCode];
    if (!q || q.price === null || !Number.isFinite(q.price) || q.price <= 0) {
      return null;
    }
    return q;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}
