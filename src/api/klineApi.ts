import type { MarketType } from '../types';
import { normalizeStockCode } from '../utils/stockHelpers';

export interface CandlePoint {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface KlineResponse {
  code: string;
  market: string;
  range: string;
  yahooSymbol: string;
  currency: string;
  regularMarketPrice: number | null;
  candles: CandlePoint[];
}

export type ChartRange = '3mo' | '6mo' | '1y';

export async function fetchKlineData(
  code: string,
  market: MarketType,
  range: ChartRange = '6mo',
  signal?: AbortSignal
): Promise<KlineResponse> {
  const cleanCode = code === 'TAIEX' ? 'TAIEX' : normalizeStockCode(code);
  const params = new URLSearchParams({
    code: cleanCode,
    market,
    range,
  });

  const res = await fetch(`/api/kline?${params.toString()}`, { signal });
  const text = await res.text();

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('K 線資料端點尚未就緒（本地開發請透過 Vercel 部署或 vercel dev 啟動 /api/kline）。');
  }

  if (!res.ok) {
    const errMsg =
      json && typeof json === 'object' && 'error' in json
        ? String((json as { error?: unknown }).error)
        : `抓取 K 線資料失敗 (${res.status})`;
    throw new Error(errMsg);
  }

  return json as KlineResponse;
}
