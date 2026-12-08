import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BellOff,
  BellRing,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import { fetchSingleFugleQuote } from '../api/fugleApi';
import { fetchKlineData, type CandlePoint } from '../api/klineApi';
import type {
  CandidateItem,
  SelectedChartStock,
  UpsertStockPayload,
  WatchlistItem,
} from '../types';
import {
  evaluateFundamentalLight,
  evaluatePassiveEntrySignal,
  evaluateSafetySummary,
  type FundamentalLightLevel,
  type PassiveSignalLevel,
  type SafetySummaryLevel,
} from '../utils/entrySignal';
import {
  evaluatePriceAlerts,
  formatPrice,
  formatSignedLots,
  formatSignedPct,
  isIndexCode,
} from '../utils/stockHelpers';
import {
  analyzeMarketRegime,
  analyzeTechnical,
  type MarketRegimeAnalysis,
  type SignalTone,
  type TechnicalAnalysisResult,
} from '../utils/technicalAnalyzer';
import { DisciplineChecklist } from './DisciplineChecklist';
import { StockModal, type StockModalPrefill } from './StockModal';
import { TradingViewChart, type ChartLiveQuote } from './TradingViewChart';

// 模組層級快取，避免分頁切換時重複抓取相同股票 K 線
const cardKlineCache = new Map<string, CandlePoint[]>();

interface WatchlistTabProps {
  watchlist: WatchlistItem[];
  candidates?: CandidateItem[];
  selectedStock: SelectedChartStock | null;
  onSelectStock: (stock: SelectedChartStock) => void;
  refreshing: boolean;
  refreshingFundamentals?: boolean;
  isMarketOpen?: boolean;
  isLiveMonitoring?: boolean;
  lastUpdated?: string;
  onRefreshQuotes: () => Promise<void>;
  onRefreshFundamentals?: () => Promise<void>;
  onUpsertStock: (payload: UpsertStockPayload) => Promise<void>;
  onDeleteStock: (code: string) => Promise<void>;
  onResetAlert: (code: string) => Promise<void>;
}

const COMPACT_SIGNAL_LABELS: Record<PassiveSignalLevel, string> = {
  ready: '🟢可進場',
  watch: '🟡觀望',
  invalid: '🔴失效',
  waiting: '🔵埋伏',
};

const SIGNAL_STYLES: Record<PassiveSignalLevel, string> = {
  ready: 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200',
  watch: 'border-amber-500/45 bg-amber-500/15 text-amber-200',
  invalid: 'border-rose-500/45 bg-rose-500/15 text-rose-200',
  waiting: 'border-sky-500/40 bg-sky-500/10 text-sky-200',
};

const FUNDAMENTAL_STYLES: Record<FundamentalLightLevel, string> = {
  green: 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200',
  yellow: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
  red: 'border-rose-500/45 bg-rose-500/15 text-rose-200',
  etf: 'border-slate-600/60 bg-slate-800/70 text-slate-200',
};

const SAFETY_SUMMARY_STYLES: Record<SafetySummaryLevel, string> = {
  green: 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200',
  yellow: 'border-amber-500/45 bg-amber-500/15 text-amber-200',
  red: 'border-rose-500/50 bg-rose-500/20 text-rose-200',
};

const TONE_TAG_STYLES: Record<SignalTone, string> = {
  bullish: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200',
  caution: 'border-amber-500/40 bg-amber-500/15 text-amber-200',
  danger: 'border-rose-500/45 bg-rose-500/15 text-rose-200',
  neutral: 'border-slate-700 bg-slate-800/80 text-slate-300',
};

export function WatchlistTab({
  watchlist,
  candidates = [],
  selectedStock,
  onSelectStock,
  refreshing,
  refreshingFundamentals = false,
  isMarketOpen = false,
  isLiveMonitoring = false,
  lastUpdated = '',
  onRefreshQuotes,
  onRefreshFundamentals,
  onUpsertStock,
  onDeleteStock,
  onResetAlert,
}: WatchlistTabProps) {
  const carouselRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Record<string, HTMLElement | null>>({});
  const scrollDebounceRef = useRef<number | null>(null);
  const isProgrammaticScrollRef = useRef(false);

  const [toolsOpen, setToolsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingStock, setEditingStock] = useState<WatchlistItem | null>(null);
  const [prefillStock, setPrefillStock] = useState<StockModalPrefill | null>(null);
  const [autoQueryAdvisor, setAutoQueryAdvisor] = useState(false);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [expandedCardCode, setExpandedCardCode] = useState<string | null>(null);
  const [indexLiveQuote, setIndexLiveQuote] = useState<ChartLiveQuote | null>(null);
  const [klineMap, setKlineMap] = useState<Record<string, CandlePoint[]>>(() =>
    Object.fromEntries(cardKlineCache.entries())
  );

  // 若目前檢視的標的是大盤指數且未在追蹤清單內（或剛點擊「📊 大盤」），向富果抓取最新指數點數
  useEffect(() => {
    if (!selectedStock || !isIndexCode(selectedStock.code)) return;
    const inWatchlist = watchlist.find((item) => item.code === selectedStock.code);
    if (inWatchlist && inWatchlist.currentPrice !== null) return;

    let cancelled = false;
    fetchSingleFugleQuote(selectedStock.code, selectedStock.market).then((q) => {
      if (cancelled || !q) return;
      setIndexLiveQuote({
        price: q.price,
        change: q.change,
        changePct: q.changePct,
      });
    });

    return () => {
      cancelled = true;
    };
  }, [selectedStock, watchlist, lastUpdated]);

  const handleSelectMarketIndex = useCallback(() => {
    const existing = watchlist.find((item) => item.code === 'IX0001');
    onSelectStock({
      market: 'TSE',
      code: 'IX0001',
      name: existing?.name || '加權指數',
    });
  }, [watchlist, onSelectStock]);

  // 潛力名單中若有對應代號的法人數據，作為籌碼安全備援
  const candidateInstMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of candidates) {
      if (c.instNetLots !== null && !map.has(c.code)) {
        map.set(c.code, c.instNetLots);
      }
    }
    return map;
  }, [candidates]);

  // 背景靜默載入自選股與加權指數（IX0001）近 3 個月日線以計算均線、大盤濾網、ATR 與進場燈號
  useEffect(() => {
    let cancelled = false;
    const targets: Array<{ code: string; market: 'TSE' | 'OTC' }> = watchlist
      .filter((item) => !cardKlineCache.has(item.code))
      .map((item) => ({ code: item.code, market: item.market }));

    if (!cardKlineCache.has('IX0001') && !targets.some((t) => t.code === 'IX0001')) {
      targets.push({ code: 'IX0001', market: 'TSE' });
    }

    if (targets.length === 0) return;

    Promise.allSettled(
      targets.map(async (target) => {
        const res = await fetchKlineData(target.code, target.market, '3mo');
        cardKlineCache.set(target.code, res.candles);
        return [target.code, res.candles] as const;
      })
    ).then((results) => {
      if (cancelled) return;
      const updates: Record<string, CandlePoint[]> = {};
      for (const r of results) {
        if (r.status === 'fulfilled') {
          updates[r.value[0]] = r.value[1];
        }
      }
      if (Object.keys(updates).length > 0) {
        setKlineMap((prev) => ({ ...prev, ...updates }));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [watchlist]);

  // 取得大盤（IX0001）即時點數與漲跌幅以驅動系統性風險濾網
  useEffect(() => {
    const inWatchlist = watchlist.find((item) => item.code === 'IX0001');
    if (inWatchlist && inWatchlist.currentPrice !== null) return;

    let cancelled = false;
    fetchSingleFugleQuote('IX0001', 'TSE').then((q) => {
      if (cancelled || !q) return;
      setIndexLiveQuote({
        price: q.price,
        change: q.change,
        changePct: q.changePct,
      });
    });

    return () => {
      cancelled = true;
    };
  }, [watchlist, lastUpdated]);

  const marketRegime = useMemo<MarketRegimeAnalysis | null>(() => {
    const indexCandles = klineMap.IX0001;
    if (!indexCandles || indexCandles.length < 5) return null;
    const trackedIndex = watchlist.find((item) => item.code === 'IX0001');
    return analyzeMarketRegime(indexCandles, {
      currentPrice: trackedIndex?.currentPrice ?? indexLiveQuote?.price ?? null,
      changePct: trackedIndex?.changePct ?? indexLiveQuote?.changePct ?? null,
    });
  }, [klineMap, watchlist, indexLiveQuote]);

  const filteredList = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return watchlist;
    return watchlist.filter(
      (item) =>
        item.code.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.note.toLowerCase().includes(q)
    );
  }, [watchlist, searchTerm]);

  const activeIndex = useMemo(() => {
    if (!selectedStock) return 0;
    const idx = filteredList.findIndex((item) => item.code === selectedStock.code);
    return idx >= 0 ? idx : 0;
  }, [filteredList, selectedStock]);

  // 捲動指定索引的卡片至輪播正中央並切換上方 K 線圖
  const scrollToCardIndex = useCallback(
    (index: number) => {
      const target = filteredList[index];
      if (!target) return;

      isProgrammaticScrollRef.current = true;
      onSelectStock({
        market: target.market,
        code: target.code,
        name: target.name,
      });

      const el = cardRefs.current[target.code];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      }

      window.setTimeout(() => {
        isProgrammaticScrollRef.current = false;
      }, 420);
    },
    [filteredList, onSelectStock]
  );

  // 左右滑動輪播時，偵測目前置中的股票卡片並自動切換上方 K 線圖
  const handleCarouselScroll = () => {
    if (isProgrammaticScrollRef.current) return;
    if (scrollDebounceRef.current !== null) {
      window.clearTimeout(scrollDebounceRef.current);
    }

    scrollDebounceRef.current = window.setTimeout(() => {
      const container = carouselRef.current;
      if (!container || filteredList.length === 0) return;

      const containerRect = container.getBoundingClientRect();
      const containerCenter = containerRect.left + containerRect.width / 2;

      let closestItem: WatchlistItem | null = null;
      let minDist = Number.POSITIVE_INFINITY;

      for (const item of filteredList) {
        const el = cardRefs.current[item.code];
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const cardCenter = rect.left + rect.width / 2;
        const dist = Math.abs(cardCenter - containerCenter);
        if (dist < minDist) {
          minDist = dist;
          closestItem = item;
        }
      }

      if (closestItem && closestItem.code !== selectedStock?.code) {
        onSelectStock({
          market: closestItem.market,
          code: closestItem.code,
          name: closestItem.name,
        });
      }
    }, 140);
  };

  useEffect(() => {
    return () => {
      if (scrollDebounceRef.current !== null) {
        window.clearTimeout(scrollDebounceRef.current);
      }
    };
  }, []);

  const handleOpenAdd = () => {
    setEditingStock(null);
    setPrefillStock(null);
    setAutoQueryAdvisor(false);
    setModalOpen(true);
  };

  const handleOpenQuickAdvisor = () => {
    const matched = selectedStock
      ? watchlist.find((item) => item.code === selectedStock.code) ?? null
      : null;

    if (matched) {
      setEditingStock(matched);
      setPrefillStock(null);
      setAutoQueryAdvisor(true);
    } else if (searchTerm.trim() && /^\d{2,6}$/.test(searchTerm.trim())) {
      setEditingStock(null);
      setPrefillStock({
        market: 'TSE',
        code: searchTerm.trim(),
      });
      setAutoQueryAdvisor(true);
    } else if (selectedStock) {
      setEditingStock(null);
      setPrefillStock({
        market: selectedStock.market,
        code: selectedStock.code,
        name: selectedStock.name,
      });
      setAutoQueryAdvisor(true);
    } else {
      setEditingStock(null);
      setPrefillStock(null);
      setAutoQueryAdvisor(false);
    }
    setModalOpen(true);
  };

  const handleOpenEdit = (item: WatchlistItem) => {
    setEditingStock(item);
    setPrefillStock(null);
    setAutoQueryAdvisor(false);
    setModalOpen(true);
  };

  const handleApplySmartSuggestion = (
    item: WatchlistItem,
    tech: TechnicalAnalysisResult
  ) => {
    setEditingStock({
      ...item,
      entryPrice: tech.levels.suggestedEntry,
      takeProfitPrice: Number((tech.levels.suggestedEntry * 1.12).toFixed(2)),
      stopLossPrice: tech.levels.hardStopLoss,
    });
    setPrefillStock(null);
    setAutoQueryAdvisor(true);
    setModalOpen(true);
  };

  const handleDelete = async (item: WatchlistItem) => {
    const label = item.name ? `${item.name} (${item.code})` : item.code;
    if (!window.confirm(`確定要從追蹤清單移除「${label}」嗎？`)) return;
    setBusyCode(`del:${item.code}`);
    try {
      await onDeleteStock(item.code);
    } finally {
      setBusyCode(null);
    }
  };

  const handleReset = async (code: string) => {
    setBusyCode(`reset:${code}`);
    try {
      await onResetAlert(code);
    } finally {
      setBusyCode(null);
    }
  };

  const selectedWatchlistItem = selectedStock
    ? watchlist.find((item) => item.code === selectedStock.code) ?? null
    : null;

  const targetPrices = selectedWatchlistItem
    ? {
        entryPrice: selectedWatchlistItem.entryPrice,
        takeProfitPrice: selectedWatchlistItem.takeProfitPrice,
        stopLossPrice: selectedWatchlistItem.stopLossPrice,
      }
    : null;

  const liveQuote = selectedWatchlistItem
    ? {
        price: selectedWatchlistItem.currentPrice,
        change: selectedWatchlistItem.change,
        changePct: selectedWatchlistItem.changePct,
      }
    : selectedStock && isIndexCode(selectedStock.code)
      ? indexLiveQuote
      : null;

  const selectedTechnical = useMemo<TechnicalAnalysisResult | null>(() => {
    if (!selectedStock) return null;
    const candles = klineMap[selectedStock.code];
    if (!candles || candles.length < 5) return null;
    const item = selectedWatchlistItem;
    const effectiveInst =
      item?.inst3dNetLots ?? candidateInstMap.get(selectedStock.code) ?? null;
    return analyzeTechnical(
      candles,
      {
        currentPrice: item?.currentPrice ?? liveQuote?.price ?? null,
        open: item?.intradayOpen ?? null,
        high: item?.intradayHigh ?? null,
        low: item?.intradayLow ?? null,
        avgPrice: item?.avgPrice ?? null,
        volumeLots: item?.intradayVolumeLots ?? null,
        tradeValue: item?.intradayTradeValue ?? null,
        inst3dNetLots: effectiveInst,
        marginChangeLots: item?.marginChangeLots ?? null,
      },
      new Date(),
      {
        marketRegime,
        customStopLoss: item?.stopLossPrice ?? null,
      }
    );
  }, [selectedStock, selectedWatchlistItem, klineMap, candidateInstMap, liveQuote, marketRegime]);

  return (
    <div className="space-y-2.5">
      {/* 上半部：K 線圖直接置頂（含即時現價、細虛線價位、右側留白與 📊 大盤快速切換） */}
      <TradingViewChart
        stock={selectedStock}
        targetPrices={targetPrices}
        liveQuote={liveQuote}
        onSelectMarketIndex={handleSelectMarketIndex}
      />

      {/* 中間過渡區：單行緊湊狀態與收合式工具列（預設收合，確保單屏同時呈現 K 線與下方卡片） */}
      <section className="rounded-xl border border-slate-800/90 bg-[#0d1321] px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
            <span className="text-xs font-bold text-slate-100">
              追蹤清單
              {filteredList.length > 0 && (
                <span className="ml-1 font-mono text-[11px] font-semibold text-sky-300">
                  {activeIndex + 1}/{filteredList.length}
                </span>
              )}
            </span>

            {isLiveMonitoring ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-300">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                </span>
                <span>即時監視中{lastUpdated ? `｜${lastUpdated}` : ''}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <span className="h-1.5 w-1.5 rounded-full bg-slate-500" />
                <span>{isMarketOpen ? '提醒已啟用' : '盤後待機'}</span>
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {/* 桌面／單手快速左右切卡按鈕 */}
            {filteredList.length > 1 && (
              <div className="hidden items-center gap-0.5 sm:inline-flex">
                <button
                  type="button"
                  onClick={() => scrollToCardIndex(Math.max(0, activeIndex - 1))}
                  disabled={activeIndex <= 0}
                  aria-label="上一檔股票"
                  className="rounded-lg border border-slate-700/80 bg-slate-800/70 p-1 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-35"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    scrollToCardIndex(Math.min(filteredList.length - 1, activeIndex + 1))
                  }
                  disabled={activeIndex >= filteredList.length - 1}
                  aria-label="下一檔股票"
                  className="rounded-lg border border-slate-700/80 bg-slate-800/70 p-1 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-35"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setToolsOpen((prev) => !prev)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition active:scale-[0.98] ${
                toolsOpen || searchTerm.trim()
                  ? 'border-sky-500/50 bg-sky-500/20 text-sky-200'
                  : 'border-slate-700/80 bg-slate-800/70 text-slate-200 hover:bg-slate-800'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>⚙️ 工具 / 檢查</span>
              {selectedTechnical && (
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                    selectedTechnical.checklist.allPassed
                      ? 'bg-emerald-500/25 text-emerald-300'
                      : selectedTechnical.checklist.passCount === 2
                        ? 'bg-amber-500/25 text-amber-300'
                        : 'bg-rose-500/25 text-rose-300'
                  }`}
                >
                  {selectedTechnical.checklist.passCount}/3
                </span>
              )}
              {toolsOpen ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* 展開後的輔助工具與檢查表面板 */}
        {toolsOpen && (
          <div className="mt-2.5 space-y-2.5 border-t border-slate-800/80 pt-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {onRefreshFundamentals && (
                <button
                  type="button"
                  onClick={() => void onRefreshFundamentals()}
                  disabled={refreshingFundamentals}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {refreshingFundamentals && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                  )}
                  <span>{refreshingFundamentals ? '⏳ 基本面更新中...' : '📊 更新基本面'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={onRefreshQuotes}
                disabled={refreshing}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 active:scale-[0.98] disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin text-sky-400' : ''}`}
                />
                <span>{refreshing ? '更新中...' : '刷新即時報價'}</span>
              </button>

              <button
                type="button"
                onClick={handleOpenAdd}
                className="inline-flex items-center gap-1 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 shadow-sm shadow-sky-500/20 transition hover:bg-sky-400 active:scale-[0.98]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>新增追蹤</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="搜尋代號、名稱或輸入代號查建議入場價..."
                  className="w-full rounded-xl border border-slate-800 bg-[#090d16] py-2 pl-8 pr-3 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500/70 focus:outline-none"
                />
              </div>

              <button
                type="button"
                onClick={handleOpenQuickAdvisor}
                className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-sky-500/40 bg-sky-500/15 px-3 py-2 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 active:scale-[0.98]"
              >
                <span>🎯 建議入場價</span>
              </button>
            </div>

            <DisciplineChecklist
              autoChecklist={selectedTechnical?.checklist ?? null}
              extraRiskAlerts={selectedTechnical?.risk.extraRiskAlerts ?? []}
              stockLabel={
                selectedStock
                  ? `${selectedStock.code} ${selectedStock.name || ''}`.trim()
                  : undefined
              }
            />
          </div>
        )}
      </section>

      {/* 下半部：水平左右滑動輪播卡片（自動連動上方 K 線圖） */}
      {filteredList.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-[#0d1321]/60 px-5 py-8 text-center">
          <p className="text-xs font-medium text-slate-300">
            {watchlist.length === 0
              ? '目前尚無追蹤股票，點上方「⚙️ 工具 / 檢查」新增追蹤標的。'
              : '找不到符合搜尋條件的追蹤股票。'}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          <div
            ref={carouselRef}
            onScroll={handleCarouselScroll}
            className="no-scrollbar -mx-4 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-[5%] pb-1 scroll-smooth sm:mx-0 sm:px-0"
          >
            {filteredList.map((item, idx) => {
              const isSelected = selectedStock?.code === item.code;
              const alerts = evaluatePriceAlerts(item);

              const effectiveInstLots =
                item.inst3dNetLots ?? candidateInstMap.get(item.code) ?? null;
              const enrichedItem: WatchlistItem =
                effectiveInstLots !== item.inst3dNetLots
                  ? { ...item, inst3dNetLots: effectiveInstLots }
                  : item;
              const signal = evaluatePassiveEntrySignal(enrichedItem, klineMap[item.code]);
              const fundamental = evaluateFundamentalLight(enrichedItem);
              const safetySummary = evaluateSafetySummary(signal, fundamental);
              const tech = analyzeTechnical(
                klineMap[item.code] ?? [],
                {
                  currentPrice: item.currentPrice,
                  open: item.intradayOpen,
                  high: item.intradayHigh,
                  low: item.intradayLow,
                  avgPrice: item.avgPrice,
                  volumeLots: item.intradayVolumeLots,
                  tradeValue: item.intradayTradeValue,
                  inst3dNetLots: effectiveInstLots,
                  marginChangeLots: item.marginChangeLots,
                },
                new Date(),
                {
                  marketRegime,
                  customStopLoss: item.stopLossPrice,
                }
              );

              const isExpanded = expandedCardCode === item.code;
              const summaryEmoji =
                safetySummary.level === 'green'
                  ? '🟢'
                  : safetySummary.level === 'red'
                    ? '🔴'
                    : '🟡';
              const compactSummary = `${summaryEmoji} ${safetySummary.greenCount}/${safetySummary.totalCount}`;

              const isIndexItem = isIndexCode(item.code);
              const yoyText =
                !isIndexItem && item.revenueYoY !== null
                  ? `${item.revenueYoY > 0 ? '+' : ''}${item.revenueYoY.toFixed(1)}%`
                  : null;
              const peText = !isIndexItem && item.pe !== null ? item.pe.toFixed(1) : null;
              const yieldText =
                !isIndexItem && item.dividendYield !== null
                  ? `${item.dividendYield.toFixed(1)}%`
                  : null;

              return (
                <article
                  key={item.code}
                  ref={(el) => {
                    cardRefs.current[item.code] = el;
                  }}
                  onClick={() => scrollToCardIndex(idx)}
                  className={`w-[90%] shrink-0 snap-center cursor-pointer rounded-2xl border px-3 py-2.5 transition sm:w-[440px] ${
                    isSelected
                      ? 'border-sky-500/80 bg-[#111b30] ring-1 ring-sky-500/30 shadow-lg shadow-sky-950/30'
                      : 'border-slate-800/90 bg-[#0d1321] opacity-85 hover:opacity-100'
                  }`}
                >
                  {/* 第 1 行：名稱 + 代號 + 市場 + 精簡綠燈數 + 現價與漲跌幅 */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <h3 className="truncate text-sm font-bold text-slate-100">
                        {item.name || item.code}
                      </h3>
                      <span className="font-mono text-xs font-semibold text-slate-400">
                        {item.code}
                      </span>
                      <span
                        className={`rounded px-1 py-0.2 text-[9px] font-bold tracking-wider ${
                          item.market === 'OTC'
                            ? 'border border-violet-500/30 bg-violet-500/15 text-violet-300'
                            : 'border border-sky-500/30 bg-sky-500/15 text-sky-300'
                        }`}
                      >
                        {item.market}
                      </span>
                      <span
                        title={safetySummary.badgeText}
                        className={`inline-flex items-center rounded-full border px-1.5 py-0.2 text-[10px] font-bold ${
                          SAFETY_SUMMARY_STYLES[safetySummary.level]
                        }`}
                      >
                        {compactSummary}
                      </span>
                      {tech && (
                        <span
                          title={`綜合風險評分：${tech.risk.score} 分（${tech.risk.gradeLabel}）`}
                          className={`inline-flex items-center rounded-full border px-1.5 py-0.2 font-mono text-[10px] font-bold tabular-nums ${
                            TONE_TAG_STYLES[tech.risk.tone]
                          }`}
                        >
                          {tech.risk.gradeEmoji} {tech.risk.score}分
                        </span>
                      )}
                      {alerts.map((badge) => {
                        const style =
                          badge.type === 'stopLoss'
                            ? badge.isTriggered
                              ? 'bg-rose-500 text-white'
                              : 'border border-rose-500/50 bg-rose-500/20 text-rose-300'
                            : badge.type === 'takeProfit'
                              ? badge.isTriggered
                                ? 'bg-emerald-500 text-slate-950'
                                : 'border border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                              : badge.isTriggered
                                ? 'bg-sky-500 text-slate-950'
                                : 'border border-sky-500/50 bg-sky-500/20 text-sky-300';
                        return (
                          <span
                            key={`${badge.type}-${badge.label}`}
                            className={`inline-flex items-center rounded-full px-1.5 py-0.2 text-[10px] font-bold ${style}`}
                          >
                            {badge.label}
                          </span>
                        );
                      })}
                    </div>

                    <div className="shrink-0 text-right">
                      <div className="font-mono text-base font-bold leading-tight tracking-tight text-white tabular-nums sm:text-lg">
                        {formatPrice(item.currentPrice)}
                      </div>
                      {item.changePct !== null && (
                        <div
                          className={`font-mono text-[10px] font-bold leading-tight tabular-nums ${
                            item.changePct > 0
                              ? 'text-rose-400'
                              : item.changePct < 0
                                ? 'text-emerald-400'
                                : 'text-slate-400'
                          }`}
                        >
                          {formatSignedPct(item.changePct)}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 第 2 行：燈號與基本面一行流（點擊展開詳細理由） */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setExpandedCardCode((prev) => (prev === item.code ? null : item.code));
                    }}
                    className="mt-1.5 flex w-full items-center justify-between gap-1.5 rounded-lg bg-slate-900/55 px-2 py-1 text-left transition hover:bg-slate-800/70"
                  >
                    <div className="flex flex-wrap items-center gap-1 text-[10px]">
                      <span
                        className={`rounded-md border px-1.5 py-0.5 font-semibold ${
                          SIGNAL_STYLES[signal.level]
                        }`}
                      >
                        {COMPACT_SIGNAL_LABELS[signal.level]}
                      </span>

                      <span
                        className={`rounded-md border px-1.5 py-0.5 font-semibold ${
                          FUNDAMENTAL_STYLES[fundamental.level]
                        }`}
                      >
                        {fundamental.badgeText}
                      </span>

                      {/* 趨勢結構標籤 */}
                      {tech && (
                        <span
                          className={`rounded-md border px-1.5 py-0.5 font-semibold ${
                            TONE_TAG_STYLES[tech.trend.tone]
                          }`}
                        >
                          {tech.trend.label}
                        </span>
                      )}

                      {/* 特殊 K 線型態標籤 */}
                      {tech && tech.candlePattern.id !== 'normal' && (
                        <span
                          className={`rounded-md border px-1.5 py-0.5 font-semibold ${
                            TONE_TAG_STYLES[tech.candlePattern.tone]
                          }`}
                        >
                          {tech.candlePattern.label}
                        </span>
                      )}

                      {/* 大盤系統性風向標籤 */}
                      {tech?.risk.marketRegime && (
                        <span
                          className={`rounded-md border px-1.5 py-0.5 font-semibold ${
                            TONE_TAG_STYLES[tech.risk.marketRegime.tone]
                          }`}
                        >
                          {tech.risk.marketRegime.label}
                        </span>
                      )}

                      {/* 高檔爆量滯漲／量價背離預警 */}
                      {tech?.risk.volumeWarnings.map((warn) => (
                        <span
                          key={warn.id}
                          className={`rounded-md border px-1.5 py-0.5 font-semibold ${
                            TONE_TAG_STYLES[warn.tone]
                          }`}
                        >
                          ⚠️ {warn.label}
                        </span>
                      ))}

                      {yoyText && (
                        <span className="rounded bg-slate-800/90 px-1.5 py-0.5 font-mono tabular-nums">
                          <span className="text-slate-400">YoY </span>
                          <span
                            className={
                              (item.revenueYoY ?? 0) > 0
                                ? 'font-semibold text-rose-400'
                                : (item.revenueYoY ?? 0) < 0
                                  ? 'font-semibold text-emerald-400'
                                  : 'text-slate-300'
                            }
                          >
                            {yoyText}
                          </span>
                        </span>
                      )}

                      {peText && (
                        <span className="rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-slate-200 tabular-nums">
                          <span className="text-slate-400">PE </span>
                          {peText}
                        </span>
                      )}

                      {yieldText && (
                        <span className="rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-amber-300 tabular-nums">
                          殖 {yieldText}
                        </span>
                      )}

                      {effectiveInstLots !== null && (
                        <span className="rounded bg-slate-800/90 px-1.5 py-0.5 font-mono tabular-nums">
                          <span className="text-slate-400">法人 </span>
                          <span
                            className={
                              effectiveInstLots > 0
                                ? 'text-rose-400'
                                : effectiveInstLots < 0
                                  ? 'text-emerald-400'
                                  : 'text-slate-300'
                            }
                          >
                            {formatSignedLots(effectiveInstLots)}張
                          </span>
                        </span>
                      )}

                      {signal.volumePrice && signal.volumePrice.label !== '量價中性' && (
                        <span
                          className={`rounded border px-1 py-0.5 font-semibold ${
                            signal.volumePrice.tone === 'warning'
                              ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                              : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                          }`}
                        >
                          {signal.volumePrice.label}
                        </span>
                      )}

                      {item.invalidationPrice !== null && item.invalidationPrice > 0 && (
                        <span className="inline-flex items-center gap-0.5 rounded border border-rose-500/30 bg-rose-500/10 px-1 py-0.5 font-mono text-rose-300 tabular-nums">
                          <ShieldAlert className="h-2.5 w-2.5" />
                          <span>{formatPrice(item.invalidationPrice)}</span>
                        </span>
                      )}
                    </div>

                    <span className="shrink-0 text-slate-500">
                      {isExpanded ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </span>
                  </button>

                  {/* 展開後的「技術／籌碼」三段式白話診斷與智能點位 */}
                  {isExpanded && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="mt-1.5 space-y-1.5 rounded-lg border border-slate-700/80 bg-slate-900/95 px-2.5 py-2 text-[11px] leading-relaxed text-slate-200"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="font-semibold text-sky-300">
                          {safetySummary.badgeText}
                          {tech ? `｜防衝動 ${tech.checklist.passCount}/3` : ''}
                        </span>

                        {tech && (
                          <button
                            type="button"
                            onClick={() => handleApplySmartSuggestion(item, tech)}
                            className="rounded-md bg-sky-500/20 border border-sky-400/50 px-2 py-0.5 text-[10px] font-bold text-sky-200 transition hover:bg-sky-500/30"
                          >
                            🎯 帶入觀察價 {formatPrice(tech.levels.suggestedEntry)}
                          </button>
                        )}
                      </div>

                      {tech ? (
                        <div className="space-y-1">
                          <div>{tech.diagnosis.dailyLine}</div>
                          <div>{tech.diagnosis.intradayLine}</div>
                          <div className="font-medium text-sky-200">{tech.diagnosis.actionLine}</div>
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 pt-0.5 font-mono text-[10px] text-slate-300">
                            <span>
                              觀察價{' '}
                              <strong className="text-sky-300">
                                {formatPrice(tech.levels.suggestedEntry)}
                              </strong>
                            </span>
                            <span>
                              硬停損{' '}
                              <strong className="text-rose-300">
                                {formatPrice(tech.levels.hardStopLoss)}
                              </strong>
                            </span>
                            <span>
                              壓力區{' '}
                              <strong className="text-amber-300">
                                {formatPrice(tech.levels.firstResistance)}
                              </strong>
                            </span>
                          </div>

                          {/* 風險預測與 ATR 波動度／高檔量價預警列 */}
                          <div className="space-y-0.5 rounded-md border border-slate-800 bg-slate-950/70 px-2 py-1.5 text-[10px] text-slate-300">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="font-bold text-slate-100">
                                風險評分 {tech.risk.gradeEmoji} {tech.risk.score}分（
                                {tech.risk.gradeLabel}）
                              </span>
                              {tech.risk.marketRegime && (
                                <span
                                  className={
                                    tech.risk.marketRegime.tone === 'danger'
                                      ? 'font-semibold text-rose-300'
                                      : tech.risk.marketRegime.tone === 'bullish'
                                        ? 'font-semibold text-emerald-300'
                                        : 'text-amber-300'
                                  }
                                >
                                  ｜{tech.risk.marketRegime.label}
                                </span>
                              )}
                            </div>

                            {tech.risk.atr && (
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-400">
                                <span className="font-mono">
                                  ATR(14) {tech.risk.atr.atrPct}%
                                </span>
                                <span>｜倉位：{tech.risk.atr.positionHint}</span>
                                {tech.risk.atr.warningText && (
                                  <span className="font-semibold text-amber-300">
                                    ⚠️ {tech.risk.atr.warningText}
                                  </span>
                                )}
                              </div>
                            )}

                            {tech.risk.volumeWarnings.map((w) => (
                              <div key={w.id} className="font-semibold text-rose-300">
                                ⚠️ {w.label}：{w.detail}
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div>
                          <span className="text-slate-400">技術／籌碼：</span>
                          {signal.reason}
                        </div>
                      )}

                      <div className="border-t border-slate-800 pt-1 text-[10px] text-slate-300">
                        <span className="text-slate-400">基本面：</span>
                        {fundamental.reason}
                      </div>
                    </div>
                  )}

                  {/* 第 3 行：單行三欄目標價位條 */}
                  <div className="mt-1.5 grid grid-cols-3 gap-1.5 text-[11px]">
                    <div className="flex items-center justify-between rounded-md border border-sky-500/20 bg-sky-500/5 px-2 py-1">
                      <span className="text-sky-300/90">進場</span>
                      <span className="font-mono font-bold text-slate-100 tabular-nums">
                        {formatPrice(item.entryPrice)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-md border border-emerald-500/20 bg-emerald-500/5 px-2 py-1">
                      <span className="text-emerald-300/90">停利</span>
                      <span className="font-mono font-bold text-slate-100 tabular-nums">
                        {formatPrice(item.takeProfitPrice)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between rounded-md border border-rose-500/20 bg-rose-500/5 px-2 py-1">
                      <span className="text-rose-300/90">停損</span>
                      <span className="font-mono font-bold text-slate-100 tabular-nums">
                        {formatPrice(item.stopLossPrice)}
                      </span>
                    </div>
                  </div>

                  {/* 已通知提示（有值才顯示） */}
                  {item.notifiedStatus && (
                    <div
                      className="mt-1.5 flex items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center gap-1 text-[11px] text-amber-200 min-w-0">
                        <BellRing className="h-3 w-3 shrink-0 text-amber-400" />
                        <span className="truncate">已通知：{item.notifiedStatus}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleReset(item.code)}
                        disabled={busyCode === `reset:${item.code}`}
                        className="inline-flex shrink-0 items-center gap-0.5 rounded border border-amber-400/40 bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/30 disabled:opacity-50"
                      >
                        {busyCode === `reset:${item.code}` ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <BellOff className="h-3 w-3" />
                        )}
                        <span>重置</span>
                      </button>
                    </div>
                  )}

                  {/* 底部備註與精簡編輯／刪除操作列（滑到此卡即自動顯示 K 線，無需看圖按鈕） */}
                  <div
                    className="mt-1.5 flex items-center justify-between gap-2 border-t border-slate-800/70 pt-1.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="truncate text-[11px] text-slate-400">
                      {item.note || '左右滑動切換自選股 K 線'}
                    </span>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(item)}
                        className="rounded-md bg-slate-800/80 px-2 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700"
                      >
                        ✏️編輯
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDelete(item)}
                        disabled={busyCode === `del:${item.code}`}
                        className="inline-flex items-center gap-0.5 rounded-md bg-rose-500/15 px-2 py-1 text-[11px] font-medium text-rose-300 transition hover:bg-rose-500/25 disabled:opacity-50"
                      >
                        {busyCode === `del:${item.code}` ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <span>🗑️刪除</span>
                        )}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {/* 輪播進度小圓點（點擊可快速跳轉） */}
          {filteredList.length > 1 && (
            <div className="flex items-center justify-center gap-1.5 pt-0.5">
              {filteredList.map((item, idx) => {
                const active = idx === activeIndex;
                return (
                  <button
                    key={item.code}
                    type="button"
                    aria-label={`切換至 ${item.name || item.code}`}
                    onClick={() => scrollToCardIndex(idx)}
                    className={`h-1.5 rounded-full transition-all ${
                      active ? 'w-5 bg-sky-400' : 'w-1.5 bg-slate-700 hover:bg-slate-500'
                    }`}
                  />
                );
              })}
            </div>
          )}
        </div>
      )}

      <StockModal
        isOpen={modalOpen}
        editingStock={editingStock}
        prefillStock={prefillStock}
        autoQueryAdvisor={autoQueryAdvisor}
        onClose={() => setModalOpen(false)}
        onSubmit={onUpsertStock}
      />
    </div>
  );
}
