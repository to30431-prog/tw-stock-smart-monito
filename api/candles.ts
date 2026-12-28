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

// 盤後歷史 1 分 K 代理（2026-12-28 勝率判定方案）
// 富果歷史行情額度 60 次/分鐘；本端點單次最多 50 檔，
// 呼叫端（盤後腳本）分批並間隔 65 秒，確保不超額度。
// API key 只在 server 端使用，不回傳、不暴露給前端。
const MAX_SYMBOLS_PER_CALL = 50;
const CONCURRENCY = 10;

interface FugleCandle {
  date?: string;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  volume?: number;
  average?: number;
}

interface FugleCandlesResponse {
  symbol?: string;
  data?: FugleCandle[];
}

export function parseSymbols(raw: string | string[] | undefined): string[] {
  const text = Array.isArray(raw) ? raw.join(',') : String(raw ?? '');
  const seen = new Set<string>();
  const symbols: string[] = [];
  for (const token of text.split(',')) {
    const code = token.trim().toUpperCase();
    if (!/^[0-9A-Z]{4,6}$/.test(code)) continue;
    if (seen.has(code)) continue;
    seen.add(code);
    symbols.push(code);
    if (symbols.length >= MAX_SYMBOLS_PER_CALL) break;
  }
  return symbols;
}

export function isValidDate(raw: string | string[] | undefined): raw is string {
  if (typeof raw !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const d = new Date(`${raw}T00:00:00+08:00`);
  return !Number.isNaN(d.getTime());
}

async function fetchCandles(
  code: string,
  date: string,
  apiKey: string
): Promise<{ code: string; candles: FugleCandle[]; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const url =
      `https://api.fugle.tw/marketdata/v1.0/stock/historical/candles/${encodeURIComponent(code)}` +
      `?from=${date}&to=${date}&timeframe=1&fields=open,high,low,close,volume,average&sort=asc`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'X-API-KEY': apiKey, Accept: 'application/json' },
      signal: controller.signal,
    });
    if (res.status === 404) {
      // 非交易日或無資料：回空陣列，不算錯誤
      return { code, candles: [] };
    }
    if (!res.ok) {
      return { code, candles: [], error: `fugle_${res.status}` };
    }
    const data = (await res.json()) as FugleCandlesResponse;
    const candles = Array.isArray(data.data) ? data.data : [];
    return { code, candles };
  } catch {
    return { code, candles: [], error: 'fetch_failed' };
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');

  const apiKey = (process.env.FUGLE_API_KEY || process.env.VITE_FUGLE_API_KEY || '').trim();
  if (!apiKey) {
    res.status(200).json({ configured: false, date: null, results: {} });
    return;
  }

  const date = req.query.date;
  if (!isValidDate(date)) {
    res.status(400).json({ error: 'date 必須為 yyyy-MM-dd' });
    return;
  }

  const symbols = parseSymbols(req.query.symbols);
  if (symbols.length === 0) {
    res.status(400).json({ error: 'symbols 必須為逗號分隔的股票代號' });
    return;
  }

  const results: Record<string, { candles: FugleCandle[]; error?: string }> = {};
  for (let i = 0; i < symbols.length; i += CONCURRENCY) {
    const batch = symbols.slice(i, i + CONCURRENCY);
    const settled = await Promise.all(batch.map((code) => fetchCandles(code, date, apiKey)));
    for (const item of settled) {
      results[item.code] = item.error
        ? { candles: item.candles, error: item.error }
        : { candles: item.candles };
    }
  }

  res.status(200).json({ configured: true, date, count: symbols.length, results });
}
