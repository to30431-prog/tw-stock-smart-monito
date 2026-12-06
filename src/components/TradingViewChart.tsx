import { useEffect, useRef } from 'react';
import { CandlestickChart, ExternalLink } from 'lucide-react';
import type { SelectedChartStock } from '../types';
import { getTradingViewSymbol } from '../utils/stockHelpers';

interface TradingViewChartProps {
  stock: SelectedChartStock | null;
}

export function TradingViewChart({ stock }: TradingViewChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const symbol = stock ? getTradingViewSymbol(stock.market, stock.code) : 'TWSE:TAIEX';

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    container.innerHTML = '';

    const widgetWrapper = document.createElement('div');
    widgetWrapper.className = 'tradingview-widget-container__widget h-full w-full';
    container.appendChild(widgetWrapper);

    const script = document.createElement('script');
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    script.type = 'text/javascript';
    script.async = true;
    script.textContent = JSON.stringify({
      autosize: true,
      symbol,
      interval: 'D',
      timezone: 'Asia/Taipei',
      theme: 'dark',
      style: '1',
      locale: 'zh_TW',
      backgroundColor: 'rgba(13, 19, 33, 1)',
      gridColor: 'rgba(30, 41, 59, 0.45)',
      allow_symbol_change: true,
      calendar: false,
      hide_side_toolbar: true,
      withdateranges: true,
      save_image: false,
      studies: ['STD;SMA', 'Volume@tv-basicstudies'],
      support_host: 'https://www.tradingview.com',
    });

    container.appendChild(script);

    return () => {
      container.innerHTML = '';
    };
  }, [symbol]);

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-800/90 bg-[#0d1321] shadow-lg shadow-black/30">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
            <CandlestickChart className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-sm font-semibold text-slate-100 sm:text-base">
                {stock ? `${stock.name || stock.code} (${stock.code})` : '台股加權指數 (TAIEX)'}
              </h2>
              {stock && (
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wider ${
                    stock.market === 'OTC'
                      ? 'bg-violet-500/20 text-violet-300 border border-violet-500/30'
                      : 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                  }`}
                >
                  {stock.market}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400">
              TradingView 日線技術圖・MA 均線 & 成交量 ({symbol})
            </p>
          </div>
        </div>

        <a
          href={`https://tw.tradingview.com/chart/?symbol=${encodeURIComponent(symbol)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-800/60 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white"
        >
          <span>全螢幕看圖</span>
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>

      <div className="relative h-[360px] w-full sm:h-[430px] lg:h-[470px]">
        <div
          ref={containerRef}
          className="tradingview-widget-container h-full w-full"
        />
      </div>
    </section>
  );
}
