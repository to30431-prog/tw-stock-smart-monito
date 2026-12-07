import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type Time,
} from 'lightweight-charts';
import { AlertCircle, CandlestickChart, ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import { fetchKlineData, type CandlePoint, type ChartRange } from '../api/klineApi';
import type { SelectedChartStock } from '../types';
import {
  formatPrice,
  formatSignedPct,
  getIndexDisplayName,
  getTradingViewSymbol,
  isIndexCode,
  normalizeStockCode,
} from '../utils/stockHelpers';

export interface ChartTargetPrices {
  entryPrice: number | null;
  takeProfitPrice: number | null;
  stopLossPrice: number | null;
}

export interface ChartLiveQuote {
  price: number | null;
  change: number | null;
  changePct: number | null;
}

interface TradingViewChartProps {
  stock: SelectedChartStock | null;
  targetPrices?: ChartTargetPrices | null;
  liveQuote?: ChartLiveQuote | null;
  onSelectMarketIndex?: () => void;
}

interface HoverSummary {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  ma5: number | null;
  ma20: number | null;
  ma60: number | null;
}

const RANGE_OPTIONS: { value: ChartRange; label: string }[] = [
  { value: '3mo', label: '3個月' },
  { value: '6mo', label: '6個月' },
  { value: '1y', label: '1年' },
];

function computeMA(candles: CandlePoint[], period: number): { time: Time; value: number }[] {
  const result: { time: Time; value: number }[] = [];
  let sum = 0;
  for (let i = 0; i < candles.length; i += 1) {
    sum += candles[i].close;
    if (i >= period) {
      sum -= candles[i - period].close;
    }
    if (i >= period - 1) {
      result.push({
        time: candles[i].time as Time,
        value: Number((sum / period).toFixed(2)),
      });
    }
  }
  return result;
}

function formatVolumeShort(vol: number): string {
  // Yahoo Finance 台股成交量單位為「股」，除以 1000 換算為「張」
  const lots = Math.round(vol / 1000);
  return `${lots.toLocaleString('zh-TW')} 張`;
}

export function TradingViewChart({
  stock,
  targetPrices,
  liveQuote,
  onSelectMarketIndex,
}: TradingViewChartProps) {
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const ma5SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ma20SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ma60SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);

  const [range, setRange] = useState<ChartRange>('6mo');
  const [candles, setCandles] = useState<CandlePoint[]>([]);
  const [loadedStockKey, setLoadedStockKey] = useState<string>('');
  const [yahooSymbol, setYahooSymbol] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [showMA5, setShowMA5] = useState(true);
  const [showMA20, setShowMA20] = useState(true);
  const [showMA60, setShowMA60] = useState(true);
  const [hoverInfo, setHoverInfo] = useState<HoverSummary | null>(null);

  const displayCode = stock ? normalizeStockCode(stock.code) : 'IX0001';
  const market = stock?.market ?? 'TSE';
  const currentStockKey = `${displayCode}:${market}`;
  const tvSymbol = stock ? getTradingViewSymbol(market, displayCode) : 'TWSE:TAIEX';
  const isViewingMarketIndex = displayCode === 'IX0001' || displayCode === 'TAIEX';
  const isCurrentIndex = isIndexCode(displayCode);
  const indexTitle = getIndexDisplayName(displayCode);

  // 若為大盤指數且尚未有外部即時報價，安全以最新兩根日 K 計算點數與漲跌作為備援
  const effectiveLiveQuote = useMemo<ChartLiveQuote | null>(() => {
    if (liveQuote && liveQuote.price !== null) return liveQuote;
    if (isCurrentIndex && candles.length > 0 && loadedStockKey === currentStockKey) {
      const last = candles[candles.length - 1];
      const prev = candles.length >= 2 ? candles[candles.length - 2] : null;
      const change = prev ? Number((last.close - prev.close).toFixed(2)) : null;
      const changePct =
        prev && prev.close > 0
          ? Number((((last.close - prev.close) / prev.close) * 100).toFixed(2))
          : null;
      return { price: last.close, change, changePct };
    }
    return liveQuote ?? null;
  }, [liveQuote, isCurrentIndex, candles, loadedStockKey, currentStockKey]);

  // 計算均線與查表 Map
  const { ma5Data, ma20Data, ma60Data, lookupByTime } = useMemo(() => {
    const ma5 = computeMA(candles, 5);
    const ma20 = computeMA(candles, 20);
    const ma60 = computeMA(candles, 60);

    const ma5Map = new Map<string, number>(ma5.map((d) => [String(d.time), d.value]));
    const ma20Map = new Map<string, number>(ma20.map((d) => [String(d.time), d.value]));
    const ma60Map = new Map<string, number>(ma60.map((d) => [String(d.time), d.value]));

    const lookup = new Map<string, HoverSummary>();
    for (const c of candles) {
      lookup.set(c.time, {
        ...c,
        ma5: ma5Map.get(c.time) ?? null,
        ma20: ma20Map.get(c.time) ?? null,
        ma60: ma60Map.get(c.time) ?? null,
      });
    }

    return { ma5Data: ma5, ma20Data: ma20, ma60Data: ma60, lookupByTime: lookup };
  }, [candles]);

  const latestSummary = useMemo<HoverSummary | null>(() => {
    if (candles.length === 0) return null;
    return lookupByTime.get(candles[candles.length - 1].time) ?? null;
  }, [candles, lookupByTime]);

  // 抓取 K 線歷史資料（切換股票或時間區間時先清空舊資料，避免新舊價位互相拉扯 Y 軸）
  useEffect(() => {
    const controller = new AbortController();
    const requestKey = `${displayCode}:${market}`;
    setLoading(true);
    setError(null);
    setCandles([]);
    setLoadedStockKey('');
    setHoverInfo(null);

    fetchKlineData(displayCode, market, range, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setCandles(res.candles);
        setLoadedStockKey(requestKey);
        setYahooSymbol(res.yahooSymbol);
        setHoverInfo(null);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setCandles([]);
        setLoadedStockKey('');
        setError(err instanceof Error ? err.message : '抓取 K 線資料失敗');
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [displayCode, market, range, reloadTick]);

  // 初始化 Lightweight Charts 實例（僅掛載一次）
  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: '#0d1321' },
        textColor: '#94a3b8',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(30, 41, 59, 0.45)' },
        horzLines: { color: 'rgba(30, 41, 59, 0.45)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: 'rgba(148, 163, 184, 0.4)', labelBackgroundColor: '#1e293b' },
        horzLine: { color: 'rgba(148, 163, 184, 0.4)', labelBackgroundColor: '#1e293b' },
      },
      rightPriceScale: {
        autoScale: true,
        borderColor: 'rgba(51, 65, 85, 0.6)',
        scaleMargins: { top: 0.1, bottom: 0.24 },
      },
      timeScale: {
        borderColor: 'rgba(51, 65, 85, 0.6)',
        timeVisible: false,
        rightOffset: 6,
      },
      handleScale: {
        axisPressedMouseMove: {
          time: true,
          price: false,
        },
        mouseWheel: true,
        pinch: true,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      width: container.clientWidth,
      height: container.clientHeight,
    });

    // 紅漲綠跌 K 線（台股慣例）
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#ef4444',
      downColor: '#10b981',
      borderVisible: false,
      wickUpColor: '#ef4444',
      wickDownColor: '#10b981',
    });

    // 下方成交量柱狀圖
    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
      lastValueVisible: false,
      priceLineVisible: false,
    });
    chart.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.78, bottom: 0 },
    });

    // 均線 MA5 / MA20 / MA60
    const ma5Series = chart.addSeries(LineSeries, {
      color: '#f59e0b',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const ma20Series = chart.addSeries(LineSeries, {
      color: '#38bdf8',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const ma60Series = chart.addSeries(LineSeries, {
      color: '#a855f7',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    ma5SeriesRef.current = ma5Series;
    ma20SeriesRef.current = ma20Series;
    ma60SeriesRef.current = ma60Series;

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) {
        chart.applyOptions({ width, height });
      }
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      priceLinesRef.current = [];
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      ma5SeriesRef.current = null;
      ma20SeriesRef.current = null;
      ma60SeriesRef.current = null;
    };
  }, []);

  // 監聽十字游標移動以更新 OHLCV / MA 資訊列
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const handleCrosshairMove = (param: { time?: Time }) => {
      if (!param.time) {
        setHoverInfo(null);
        return;
      }
      const key = String(param.time);
      setHoverInfo(lookupByTime.get(key) ?? null);
    };

    chart.subscribeCrosshairMove(handleCrosshairMove);
    return () => {
      chart.unsubscribeCrosshairMove(handleCrosshairMove);
    };
  }, [lookupByTime]);

  const entryPrice = targetPrices?.entryPrice ?? null;
  const takeProfitPrice = targetPrices?.takeProfitPrice ?? null;
  const stopLossPrice = targetPrices?.stopLossPrice ?? null;

  // 嚴格依序：先清除舊參考線 -> 寫入新 K 線／均線／量能 -> 繪製新參考線 -> 強制自動縮放 Y 軸與 X 軸
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    const ma5Series = ma5SeriesRef.current;
    const ma20Series = ma20SeriesRef.current;
    const ma60Series = ma60SeriesRef.current;
    const chart = chartRef.current;

    if (!candleSeries || !volumeSeries || !ma5Series || !ma20Series || !ma60Series || !chart) {
      return;
    }

    // 1. 先徹底移除舊股票的進場／停利／停損參考線
    for (const line of priceLinesRef.current) {
      candleSeries.removePriceLine(line);
    }
    priceLinesRef.current = [];

    // 2. 更新 K 線、成交量與均線資料
    candleSeries.setData(
      candles.map((c) => ({
        time: c.time as Time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    volumeSeries.setData(
      candles.map((c) => ({
        time: c.time as Time,
        value: c.volume,
        color: c.close >= c.open ? 'rgba(239, 68, 68, 0.42)' : 'rgba(16, 185, 129, 0.42)',
      }))
    );

    ma5Series.setData(ma5Data);
    ma20Series.setData(ma20Data);
    ma60Series.setData(ma60Data);

    // 3. 僅在 K 線資料屬於目前股票時，重新加上新股票的價位參考線（畫布內不顯示文字色塊，只保留右側 Y 軸價格標籤）
    if (candles.length > 0 && loadedStockKey === currentStockKey) {
      const linesToAdd: Array<{ price: number; color: string }> = [];

      if (entryPrice !== null && entryPrice > 0) {
        linesToAdd.push({ price: entryPrice, color: '#38bdf8' });
      }
      if (takeProfitPrice !== null && takeProfitPrice > 0) {
        linesToAdd.push({ price: takeProfitPrice, color: '#10b981' });
      }
      if (stopLossPrice !== null && stopLossPrice > 0) {
        linesToAdd.push({ price: stopLossPrice, color: '#f43f5e' });
      }

      priceLinesRef.current = linesToAdd.map((cfg) =>
        candleSeries.createPriceLine({
          price: cfg.price,
          color: cfg.color,
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: '',
        })
      );
    }

    // 4. 強制重設右側價格軸與時間軸自動縮放（並保留右側 6 根 K 棒留白）
    const resetAxes = () => {
      chart.priceScale('right').applyOptions({ autoScale: true });
      chart.priceScale('volume').applyOptions({ autoScale: true });
      chart.timeScale().applyOptions({ rightOffset: 6 });
      if (candles.length > 0) {
        chart.timeScale().fitContent();
      }
    };

    resetAxes();
    const rafId = window.requestAnimationFrame(resetAxes);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    candles,
    ma5Data,
    ma20Data,
    ma60Data,
    entryPrice,
    takeProfitPrice,
    stopLossPrice,
    loadedStockKey,
    currentStockKey,
  ]);

  // 切換均線顯示/隱藏
  useEffect(() => {
    ma5SeriesRef.current?.applyOptions({ visible: showMA5 });
  }, [showMA5]);

  useEffect(() => {
    ma20SeriesRef.current?.applyOptions({ visible: showMA20 });
  }, [showMA20]);

  useEffect(() => {
    ma60SeriesRef.current?.applyOptions({ visible: showMA60 });
  }, [showMA60]);

  const activeInfo = hoverInfo ?? latestSummary;

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-800/90 bg-[#0d1321] shadow-lg shadow-black/30">
      {/* 標題列（含該股即時價格與漲跌） */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
              <CandlestickChart className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="truncate text-sm font-semibold text-slate-100">
                  {stock
                    ? `${stock.name || indexTitle || displayCode} (${displayCode})`
                    : '加權指數 (IX0001)'}
                </h2>
                {isCurrentIndex ? (
                  <span className="shrink-0 rounded border border-slate-600/70 bg-slate-800/80 px-1.5 py-0.5 text-[10px] font-semibold text-slate-200">
                    大盤指數
                  </span>
                ) : (
                  stock && (
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wider ${
                        market === 'OTC'
                          ? 'border border-violet-500/30 bg-violet-500/20 text-violet-300'
                          : 'border border-sky-500/30 bg-sky-500/20 text-sky-300'
                      }`}
                    >
                      {market}
                    </span>
                  )
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                日 K 線・MA 均線與成交量{yahooSymbol ? ` (${yahooSymbol})` : ''}
              </p>
            </div>
          </div>

          {/* 即時盤中價格與漲跌（隨 15 秒更新同步跳動） */}
          {effectiveLiveQuote && effectiveLiveQuote.price !== null && (
            <div className="flex items-baseline gap-1.5 rounded-xl border border-slate-800/90 bg-slate-900/75 px-2.5 py-1">
              <span
                className={`font-mono text-lg font-bold leading-none tracking-tight tabular-nums sm:text-xl ${
                  (effectiveLiveQuote.changePct ?? effectiveLiveQuote.change ?? 0) > 0
                    ? 'text-rose-400'
                    : (effectiveLiveQuote.changePct ?? effectiveLiveQuote.change ?? 0) < 0
                      ? 'text-emerald-400'
                      : 'text-white'
                }`}
              >
                {formatPrice(effectiveLiveQuote.price)}
              </span>

              {(effectiveLiveQuote.change !== null || effectiveLiveQuote.changePct !== null) && (
                <span
                  className={`font-mono text-xs font-bold leading-none tabular-nums ${
                    (effectiveLiveQuote.changePct ?? effectiveLiveQuote.change ?? 0) > 0
                      ? 'text-rose-400'
                      : (effectiveLiveQuote.changePct ?? effectiveLiveQuote.change ?? 0) < 0
                        ? 'text-emerald-400'
                        : 'text-slate-400'
                  }`}
                >
                  {effectiveLiveQuote.change !== null && (
                    <span>
                      {effectiveLiveQuote.change > 0
                        ? `+${effectiveLiveQuote.change.toFixed(2)}`
                        : effectiveLiveQuote.change.toFixed(2)}
                    </span>
                  )}
                  {effectiveLiveQuote.change !== null && effectiveLiveQuote.changePct !== null && ' '}
                  {effectiveLiveQuote.changePct !== null && (
                    <span>
                      {effectiveLiveQuote.change !== null
                        ? `(${formatSignedPct(effectiveLiveQuote.changePct)})`
                        : formatSignedPct(effectiveLiveQuote.changePct)}
                    </span>
                  )}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* 一鍵看大盤按鈕 */}
          {onSelectMarketIndex && (
            <button
              type="button"
              onClick={onSelectMarketIndex}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition active:scale-[0.97] ${
                isViewingMarketIndex
                  ? 'border-amber-400/70 bg-amber-500/20 text-amber-200 shadow-sm shadow-amber-500/15'
                  : 'border-slate-700/80 bg-slate-800/70 text-slate-200 hover:border-slate-600 hover:bg-slate-800'
              }`}
            >
              <span>📊 大盤</span>
            </button>
          )}

          {/* 區間切換 */}
          <div className="inline-flex rounded-lg border border-slate-800 bg-slate-900/80 p-0.5">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setRange(opt.value)}
                className={`rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                  range === opt.value
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* 備用外部連結：TradingView 官網 */}
          <a
            href={`https://tw.tradingview.com/chart/?symbol=${encodeURIComponent(tvSymbol)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-800/60 px-2 py-1.5 text-[11px] font-medium text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white"
          >
            <span className="hidden sm:inline">在 TradingView 官網開啟</span>
            <span className="sm:hidden">TV</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>

      {/* 圖例開關 & OHLCV 數值列 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/60 bg-slate-900/40 px-4 py-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowMA5((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono font-semibold transition ${
              showMA5
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                : 'border-slate-800 bg-slate-900/60 text-slate-500 line-through'
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-amber-400" />
            <span>MA5</span>
            {activeInfo?.ma5 !== null && activeInfo?.ma5 !== undefined && (
              <span>{formatPrice(activeInfo.ma5)}</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowMA20((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono font-semibold transition ${
              showMA20
                ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                : 'border-slate-800 bg-slate-900/60 text-slate-500 line-through'
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-sky-400" />
            <span>MA20</span>
            {activeInfo?.ma20 !== null && activeInfo?.ma20 !== undefined && (
              <span>{formatPrice(activeInfo.ma20)}</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowMA60((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono font-semibold transition ${
              showMA60
                ? 'border-purple-500/40 bg-purple-500/15 text-purple-300'
                : 'border-slate-800 bg-slate-900/60 text-slate-500 line-through'
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-purple-400" />
            <span>MA60</span>
            {activeInfo?.ma60 !== null && activeInfo?.ma60 !== undefined && (
              <span>{formatPrice(activeInfo.ma60)}</span>
            )}
          </button>
        </div>

        {activeInfo && (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-slate-300 tabular-nums">
            <span className="text-slate-400">{activeInfo.time}</span>
            <span>開 {formatPrice(activeInfo.open)}</span>
            <span>高 {formatPrice(activeInfo.high)}</span>
            <span>低 {formatPrice(activeInfo.low)}</span>
            <span
              className={
                activeInfo.close >= activeInfo.open
                  ? 'font-bold text-rose-400'
                  : 'font-bold text-emerald-400'
              }
            >
              收 {formatPrice(activeInfo.close)}
            </span>
            <span className="text-slate-400">量 {formatVolumeShort(activeInfo.volume)}</span>
          </div>
        )}
      </div>

      {/* 目標價位虛線圖例提示（若有設定） */}
      {targetPrices &&
        (targetPrices.entryPrice || targetPrices.takeProfitPrice || targetPrices.stopLossPrice) && (
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-800/50 bg-[#0b1120] px-4 py-1.5 text-[11px]">
            <span className="text-slate-500">價位參考線：</span>
            {targetPrices.entryPrice !== null && targetPrices.entryPrice > 0 && (
              <span className="font-mono font-semibold text-sky-300">
                --- 進場 {formatPrice(targetPrices.entryPrice)}
              </span>
            )}
            {targetPrices.takeProfitPrice !== null && targetPrices.takeProfitPrice > 0 && (
              <span className="font-mono font-semibold text-emerald-300">
                --- 停利 {formatPrice(targetPrices.takeProfitPrice)}
              </span>
            )}
            {targetPrices.stopLossPrice !== null && targetPrices.stopLossPrice > 0 && (
              <span className="font-mono font-semibold text-rose-300">
                --- 停損 {formatPrice(targetPrices.stopLossPrice)}
              </span>
            )}
          </div>
        )}

      {/* 圖表畫布區域（針對手機單屏同時容納 K 線＋下方滑動卡片最佳化高度） */}
      <div className="relative h-[250px] w-full sm:h-[340px] lg:h-[400px]">
        <div ref={chartContainerRef} className="h-full w-full" />

        {loading && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[#0d1321]/80 backdrop-blur-[1px]">
            <Loader2 className="mb-2 h-6 w-6 animate-spin text-sky-400" />
            <span className="text-xs font-medium text-slate-300">
              正在載入 {displayCode} 歷史日 K 線...
            </span>
          </div>
        )}

        {!loading && error && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[#0d1321]/95 px-6 text-center">
            <AlertCircle className="mb-2 h-7 w-7 text-rose-400" />
            <p className="max-w-md text-sm font-medium text-rose-200">{error}</p>
            <button
              type="button"
              onClick={() => setReloadTick((n) => n + 1)}
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>重新載入圖表</span>
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
