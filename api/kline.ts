interface VercelRequest {
  query: Record<string, string | string[] | undefined>;
}

interface VercelResponse {
  status: (code: number) => VercelResponse;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
}

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        symbol?: string;
        currency?: string;
        regularMarketPrice?: number;
      };
      timestamp?: number[];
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
    error?: {
      code?: string;
      description?: string;
    };
  };
}

function padStockCode(raw: string): string {
  const cleaned = raw.trim().toUpperCase();
  if (/^\d+$/.test(cleaned) && cleaned.length < 4) {
    return cleaned.padStart(4, '0');
  }
  return cleaned;
}

function toTaipeiDate(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

async function fetchYahooChart(yahooSymbol: string, range: string) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    yahooSymbol
  )}?range=${encodeURIComponent(range)}&interval=1d`;

  const response = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    return null;
  }

  const data = (await response.json()) as YahooChartResponse;
  const result = data.chart?.result?.[0];
  if (!result || !Array.isArray(result.timestamp) || result.timestamp.length === 0) {
    return null;
  }

  const quote = result.indicators?.quote?.[0];
  if (!quote) return null;

  const opens = quote.open ?? [];
  const highs = quote.high ?? [];
  const lows = quote.low ?? [];
  const closes = quote.close ?? [];
  const volumes = quote.volume ?? [];

  const byDate = new Map<
    string,
    { time: string; open: number; high: number; low: number; close: number; volume: number }
  >();

  for (let i = 0; i < result.timestamp.length; i += 1) {
    const ts = result.timestamp[i];
    const open = opens[i];
    const high = highs[i];
    const low = lows[i];
    const close = closes[i];
    const volume = volumes[i] ?? 0;

    if (
      ts === undefined ||
      open === null ||
      open === undefined ||
      high === null ||
      high === undefined ||
      low === null ||
      low === undefined ||
      close === null ||
      close === undefined
    ) {
      continue;
    }

    const time = toTaipeiDate(ts);
    byDate.set(time, {
      time,
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: Math.max(0, Math.round(volume)),
    });
  }

  const candles = Array.from(byDate.values()).sort((a, b) => a.time.localeCompare(b.time));
  if (candles.length === 0) return null;

  return {
    yahooSymbol,
    currency: result.meta?.currency ?? 'TWD',
    regularMarketPrice: result.meta?.regularMarketPrice ?? candles[candles.length - 1].close,
    candles,
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');

  const rawCode = Array.isArray(req.query.code) ? req.query.code[0] : req.query.code;
  const rawMarket = Array.isArray(req.query.market) ? req.query.market[0] : req.query.market;
  const rawRange = Array.isArray(req.query.range) ? req.query.range[0] : req.query.range;

  const allowedRanges = new Set(['3mo', '6mo', '1y', '2y']);
  const range = rawRange && allowedRanges.has(rawRange) ? rawRange : '6mo';
  const code = padStockCode(rawCode ?? 'TAIEX');
  const market = (rawMarket ?? 'TSE').toUpperCase();

  let symbolsToTry: string[];
  if (code === 'IX0001' || code === 'TAIEX' || code === '^TWII') {
    symbolsToTry = ['^TWII'];
  } else if (code === 'IX0043' || code === '^TWOII') {
    symbolsToTry = ['^TWOII'];
  } else if (market === 'OTC') {
    symbolsToTry = [`${code}.TWO`, `${code}.TW`];
  } else {
    symbolsToTry = [`${code}.TW`, `${code}.TWO`];
  }

  try {
    for (const sym of symbolsToTry) {
      const payload = await fetchYahooChart(sym, range);
      if (payload) {
        res.status(200).json({
          code,
          market,
          range,
          ...payload,
        });
        return;
      }
    }

    res.status(404).json({
      error: `查無 ${code} 的歷史日線資料，請確認股票代號與上市/上櫃別是否正確。`,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : '抓取 Yahoo Finance K 線資料失敗',
    });
  }
}
