import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BellOff,
  BellRing,
  ChevronDown,
  ChevronUp,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react';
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
} from '../utils/stockHelpers';
import { DisciplineChecklist } from './DisciplineChecklist';
import { StockModal, type StockModalPrefill } from './StockModal';
import { TradingViewChart } from './TradingViewChart';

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
  const chartSectionRef = useRef<HTMLDivElement | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingStock, setEditingStock] = useState<WatchlistItem | null>(null);
  const [prefillStock, setPrefillStock] = useState<StockModalPrefill | null>(null);
  const [autoQueryAdvisor, setAutoQueryAdvisor] = useState(false);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [expandedCardCode, setExpandedCardCode] = useState<string | null>(null);
  const [klineMap, setKlineMap] = useState<Record<string, CandlePoint[]>>(() =>
    Object.fromEntries(cardKlineCache.entries())
  );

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

  // 背景靜默載入自選股近 3 個月日線以計算均線、量價標籤與被動進場燈號
  useEffect(() => {
    let cancelled = false;
    const missing = watchlist.filter((item) => !cardKlineCache.has(item.code));
    if (missing.length === 0) return;

    Promise.allSettled(
      missing.map(async (item) => {
        const res = await fetchKlineData(item.code, item.market, '3mo');
        cardKlineCache.set(item.code, res.candles);
        return [item.code, res.candles] as const;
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

  const filteredList = watchlist.filter((item) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      item.code.toLowerCase().includes(q) ||
      item.name.toLowerCase().includes(q) ||
      item.note.toLowerCase().includes(q)
    );
  });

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

  const handleSelectCard = (item: WatchlistItem, scrollToChart = false) => {
    onSelectStock({
      market: item.market,
      code: item.code,
      name: item.name,
    });
    if (scrollToChart) {
      chartSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
    : null;

  return (
    <div className="space-y-3">
      {/* 互動式技術分析 K 線圖（含頂部橫向股票快速切換膠囊列與即時報價） */}
      <div ref={chartSectionRef} className="scroll-mt-16">
        <TradingViewChart
          stock={selectedStock}
          targetPrices={targetPrices}
          liveQuote={liveQuote}
          watchlist={watchlist}
          onSelectStock={onSelectStock}
        />
      </div>

      {/* 下單前防衝動 3 題檢查表（精簡高度） */}
      <DisciplineChecklist />

      {/* 自選股操作列 */}
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <h2 className="text-sm font-bold text-slate-100 sm:text-base">我的追蹤清單</h2>
            <span className="rounded-full border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] font-semibold text-slate-300">
              {watchlist.length} 檔
            </span>
            {isLiveMonitoring ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-300">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                </span>
                <span>即時監視中｜最後同步 {lastUpdated || '--:--:--'}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                <span className="h-2 w-2 rounded-full bg-slate-600" />
                <span>{isMarketOpen ? '前景暫停輪詢' : '盤後待機'}</span>
              </span>
            )}
          </div>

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
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin text-sky-400' : ''}`} />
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
        </div>

        {/* 精簡搜尋列 + 快速試算建議入場價 */}
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="搜尋代號、名稱或輸入代號查建議入場價..."
              className="w-full rounded-xl border border-slate-800 bg-[#0d1321] py-2 pl-8 pr-3 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500/70 focus:outline-none sm:text-sm"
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

        {/* 高密度緊湊自選股卡片清單（手機一頁約可見 3～4 檔） */}
        {filteredList.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-[#0d1321]/60 px-5 py-10 text-center">
            <p className="text-xs font-medium text-slate-300 sm:text-sm">
              {watchlist.length === 0
                ? '目前尚無追蹤股票，點擊上方「新增追蹤」或從潛力股名單加入。'
                : '找不到符合搜尋條件的追蹤股票。'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {filteredList.map((item) => {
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

              const isExpanded = expandedCardCode === item.code;
              const summaryEmoji =
                safetySummary.level === 'green'
                  ? '🟢'
                  : safetySummary.level === 'red'
                    ? '🔴'
                    : '🟡';
              const compactSummary = `${summaryEmoji} ${safetySummary.greenCount}/${safetySummary.totalCount}`;

              const yoyText =
                item.revenueYoY !== null
                  ? `${item.revenueYoY > 0 ? '+' : ''}${item.revenueYoY.toFixed(1)}%`
                  : null;
              const peText = item.pe !== null ? item.pe.toFixed(1) : null;
              const yieldText =
                item.dividendYield !== null ? `${item.dividendYield.toFixed(1)}%` : null;

              return (
                <article
                  key={item.code}
                  onClick={() => handleSelectCard(item, false)}
                  className={`rounded-xl border px-3 py-2.5 transition ${
                    isSelected
                      ? 'border-sky-500/80 bg-[#111b30] ring-1 ring-sky-500/25'
                      : 'border-slate-800/90 bg-[#0d1321] hover:border-slate-700 hover:bg-[#10182a]'
                  }`}
                >
                  {/* 第 1 行：名稱 + 代號 + 市場 + 精簡綠燈數 + 現價 */}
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

                  {/* 展開後的燈號判斷理由（預設收合） */}
                  {isExpanded && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="mt-1.5 space-y-1 rounded-lg border border-slate-700/80 bg-slate-900/90 px-2.5 py-2 text-[11px] leading-relaxed text-slate-200"
                    >
                      <div>
                        <span className="font-semibold text-sky-300">
                          {safetySummary.badgeText}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400">技術／籌碼：</span>
                        {signal.reason}
                      </div>
                      <div>
                        <span className="text-slate-400">基本面：</span>
                        {fundamental.reason}
                      </div>
                    </div>
                  )}

                  {/* 第 3 行：單行三欄目標價位條 + 精簡備註／操作按鈕列 */}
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

                  {/* 已通知提示（有值才顯示，極致緊湊） */}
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

                  {/* 底部備註與低高度精簡操作列 */}
                  <div
                    className="mt-1.5 flex items-center justify-between gap-2 border-t border-slate-800/70 pt-1.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="truncate text-[11px] text-slate-400">
                      {item.note || (isSelected ? '目前 K 線顯示中' : '')}
                    </span>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleSelectCard(item, true)}
                        className={`rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                          isSelected
                            ? 'bg-sky-500/20 text-sky-300'
                            : 'bg-slate-800/70 text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        📈看圖
                      </button>

                      <button
                        type="button"
                        onClick={() => handleOpenEdit(item)}
                        className="rounded-md bg-slate-800/70 px-2 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-800"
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
        )}
      </section>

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
