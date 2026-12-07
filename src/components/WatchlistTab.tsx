import { useEffect, useMemo, useState } from 'react';
import {
  BellOff,
  BellRing,
  CandlestickChart,
  ChevronDown,
  ChevronUp,
  Edit3,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  StickyNote,
  Trash2,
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
  calcDistancePct,
  evaluatePriceAlerts,
  formatPrice,
  formatSignedLots,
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
  lastUpdated?: string;
  onRefreshQuotes: () => Promise<void>;
  onRefreshFundamentals?: () => Promise<void>;
  onUpsertStock: (payload: UpsertStockPayload) => Promise<void>;
  onDeleteStock: (code: string) => Promise<void>;
  onResetAlert: (code: string) => Promise<void>;
}

const SIGNAL_STYLES: Record<PassiveSignalLevel, string> = {
  ready: 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25',
  watch: 'border-amber-500/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25',
  invalid: 'border-rose-500/45 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25',
  waiting: 'border-sky-500/40 bg-sky-500/10 text-sky-200 hover:bg-sky-500/20',
};

const FUNDAMENTAL_STYLES: Record<FundamentalLightLevel, string> = {
  green: 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25',
  yellow: 'border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20',
  red: 'border-rose-500/45 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25',
  etf: 'border-slate-600/60 bg-slate-800/70 text-slate-200 hover:bg-slate-800',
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
  lastUpdated = '',
  onRefreshQuotes,
  onRefreshFundamentals,
  onUpsertStock,
  onDeleteStock,
  onResetAlert,
}: WatchlistTabProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingStock, setEditingStock] = useState<WatchlistItem | null>(null);
  const [prefillStock, setPrefillStock] = useState<StockModalPrefill | null>(null);
  const [autoQueryAdvisor, setAutoQueryAdvisor] = useState(false);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [expandedDetailKey, setExpandedDetailKey] = useState<string | null>(null);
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

  const handleSelectCard = (item: WatchlistItem) => {
    onSelectStock({
      market: item.market,
      code: item.code,
      name: item.name,
    });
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

  return (
    <div className="space-y-4">
      {/* 互動式技術分析 K 線圖 */}
      <TradingViewChart stock={selectedStock} targetPrices={targetPrices} />

      {/* 下單前防衝動 3 題檢查表 */}
      <DisciplineChecklist />

      {/* 自選股操作列 */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-slate-100">我的追蹤清單</h2>
            <span className="rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-0.5 text-xs font-semibold text-slate-300">
              {watchlist.length} 檔
            </span>
            {isMarketOpen ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-300/90">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                <span>即時更新中｜最後同步 {lastUpdated || '--:--:--'}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                <span className="h-1.5 w-1.5 rounded-full bg-slate-500" />
                <span>盤後休市</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onRefreshFundamentals && (
              <button
                type="button"
                onClick={() => void onRefreshFundamentals()}
                disabled={refreshingFundamentals}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 sm:text-sm"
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
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 active:scale-[0.98] disabled:opacity-60 sm:text-sm"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin text-sky-400' : ''}`} />
              <span>{refreshing ? '更新中...' : '刷新即時報價'}</span>
            </button>

            <button
              type="button"
              onClick={handleOpenAdd}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 shadow-sm shadow-sky-500/20 transition hover:bg-sky-400 active:scale-[0.98] sm:text-sm"
            >
              <Plus className="h-4 w-4" />
              <span>新增追蹤股票</span>
            </button>
          </div>
        </div>

        {/* 搜尋列 + 快速試算建議入場價 */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="搜尋代號、名稱或輸入代號查建議入場價..."
              className="w-full rounded-xl border border-slate-800 bg-[#0d1321] py-2.5 pl-10 pr-4 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500/70 focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={handleOpenQuickAdvisor}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 px-3.5 py-2.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 active:scale-[0.98]"
          >
            <span>🎯 建議入場價</span>
          </button>
        </div>

        {/* 卡片清單 */}
        {filteredList.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-800 bg-[#0d1321]/60 px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-300">
              {watchlist.length === 0
                ? '目前尚無追蹤股票，點擊上方「新增追蹤股票」或從潛力股名單加入。'
                : '找不到符合搜尋條件的追蹤股票。'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {filteredList.map((item) => {
              const isSelected = selectedStock?.code === item.code;
              const alerts = evaluatePriceAlerts(item);
              const entryDist = calcDistancePct(item.currentPrice, item.entryPrice);
              const tpDist = calcDistancePct(item.currentPrice, item.takeProfitPrice);
              const slDist = calcDistancePct(item.currentPrice, item.stopLossPrice);

              const effectiveInstLots =
                item.inst3dNetLots ?? candidateInstMap.get(item.code) ?? null;
              const enrichedItem: WatchlistItem =
                effectiveInstLots !== item.inst3dNetLots
                  ? { ...item, inst3dNetLots: effectiveInstLots }
                  : item;
              const signal = evaluatePassiveEntrySignal(enrichedItem, klineMap[item.code]);
              const fundamental = evaluateFundamentalLight(enrichedItem);
              const safetySummary = evaluateSafetySummary(signal, fundamental);

              const techDetailKey = `tech:${item.code}`;
              const fundDetailKey = `fund:${item.code}`;
              const isTechDetailOpen = expandedDetailKey === techDetailKey;
              const isFundDetailOpen = expandedDetailKey === fundDetailKey;

              const yoyText =
                item.revenueYoY !== null
                  ? `${item.revenueYoY > 0 ? '+' : ''}${item.revenueYoY.toFixed(1)}%`
                  : '—';
              const peText = item.pe !== null ? item.pe.toFixed(1) : '—';
              const yieldText =
                item.dividendYield !== null ? `${item.dividendYield.toFixed(1)}%` : null;

              return (
                <article
                  key={item.code}
                  onClick={() => handleSelectCard(item)}
                  className={`group cursor-pointer rounded-2xl border p-4 transition ${
                    isSelected
                      ? 'border-sky-500/80 bg-[#111b30] ring-1 ring-sky-500/30 shadow-lg shadow-sky-950/30'
                      : 'border-slate-800/90 bg-[#0d1321] hover:border-slate-700 hover:bg-[#10182a]'
                  }`}
                >
                  {/* 頂部：股票標題 + 安全綠燈數總結徽章 + 現價 */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="truncate text-base font-bold text-slate-100">
                          {item.name || item.code}
                        </h3>
                        <span className="font-mono text-sm font-semibold text-slate-400">
                          {item.code}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wider ${
                            item.market === 'OTC'
                              ? 'border border-violet-500/30 bg-violet-500/15 text-violet-300'
                              : 'border border-sky-500/30 bg-sky-500/15 text-sky-300'
                          }`}
                        >
                          {item.market}
                        </span>
                      </div>

                      {/* 安全綠燈數總結徽章 + 到價徽章 */}
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                            SAFETY_SUMMARY_STYLES[safetySummary.level]
                          }`}
                        >
                          {safetySummary.badgeText}
                        </span>

                        {alerts.map((badge) => {
                          const style =
                            badge.type === 'stopLoss'
                              ? badge.isTriggered
                                ? 'bg-rose-500 text-white shadow-sm shadow-rose-500/40'
                                : 'border border-rose-500/50 bg-rose-500/20 text-rose-300'
                              : badge.type === 'takeProfit'
                                ? badge.isTriggered
                                  ? 'bg-emerald-500 text-slate-950 shadow-sm shadow-emerald-500/40'
                                  : 'border border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                                : badge.isTriggered
                                  ? 'bg-sky-500 text-slate-950 shadow-sm shadow-sky-500/40'
                                  : 'border border-sky-500/50 bg-sky-500/20 text-sky-300';

                          return (
                            <span
                              key={`${badge.type}-${badge.label}`}
                              className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold ${style}`}
                            >
                              {badge.label}
                            </span>
                          );
                        })}
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <div className="text-[11px] font-medium text-slate-400">現價</div>
                      <div className="font-mono text-xl font-bold tracking-tight text-white tabular-nums">
                        {formatPrice(item.currentPrice)}
                      </div>
                    </div>
                  </div>

                  {/* 雙燈號並列區：技術／籌碼燈號 + 基本面專屬燈號 */}
                  <div
                    className="mt-3 grid grid-cols-2 gap-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedDetailKey((prev) =>
                          prev === techDetailKey ? null : techDetailKey
                        )
                      }
                      className={`flex items-center justify-between gap-1 rounded-xl border px-2.5 py-1.5 text-left transition ${
                        SIGNAL_STYLES[signal.level]
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[10px] opacity-75">技術／籌碼</div>
                        <div className="truncate text-xs font-bold">{signal.badgeText}</div>
                      </div>
                      {isTechDetailOpen ? (
                        <ChevronUp className="h-3.5 w-3.5 shrink-0 opacity-80" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-80" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setExpandedDetailKey((prev) =>
                          prev === fundDetailKey ? null : fundDetailKey
                        )
                      }
                      className={`flex items-center justify-between gap-1 rounded-xl border px-2.5 py-1.5 text-left transition ${
                        FUNDAMENTAL_STYLES[fundamental.level]
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[10px] opacity-75">基本面</div>
                        <div className="truncate text-xs font-bold">{fundamental.badgeText}</div>
                      </div>
                      {isFundDetailOpen ? (
                        <ChevronUp className="h-3.5 w-3.5 shrink-0 opacity-80" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-80" />
                      )}
                    </button>
                  </div>

                  {/* 點擊燈號展開的簡短判斷理由 */}
                  {(isTechDetailOpen || isFundDetailOpen) && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="mt-2 rounded-xl border border-slate-700/80 bg-slate-900/85 px-3 py-2 text-xs leading-relaxed text-slate-200"
                    >
                      <span className="mr-1.5 font-semibold text-slate-400">
                        {isTechDetailOpen ? '技術／籌碼判斷：' : '基本面判斷：'}
                      </span>
                      {isTechDetailOpen ? signal.reason : fundamental.reason}
                    </div>
                  )}

                  {/* 精簡基本面與籌碼資訊列 */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-xl border border-slate-800/80 bg-slate-900/50 px-2.5 py-2 text-[11px]">
                    {/* 營收 YoY */}
                    <span className="font-mono tabular-nums">
                      <span className="text-slate-400">營收YoY </span>
                      <span
                        className={
                          item.revenueYoY !== null
                            ? item.revenueYoY > 0
                              ? 'font-semibold text-rose-400'
                              : item.revenueYoY < 0
                                ? 'font-semibold text-emerald-400'
                                : 'text-slate-300'
                            : 'text-slate-500'
                        }
                      >
                        {yoyText}
                      </span>
                    </span>

                    {/* 本益比 / 殖利率 */}
                    <span className="font-mono text-slate-300 tabular-nums">
                      <span className="text-slate-400">PE </span>
                      <span className={item.pe !== null ? 'font-semibold text-slate-200' : 'text-slate-500'}>
                        {peText}
                      </span>
                      {yieldText && (
                        <>
                          <span className="mx-1 text-slate-600">/</span>
                          <span className="text-slate-400">殖利率 </span>
                          <span className="font-semibold text-amber-300">{yieldText}</span>
                        </>
                      )}
                    </span>

                    {/* 三大法人摘要（有值才顯示，無值安全略過） */}
                    {item.instSummary ? (
                      <span className="font-medium text-slate-200">{item.instSummary}</span>
                    ) : effectiveInstLots !== null ? (
                      <span className="font-mono font-semibold tabular-nums">
                        <span className="text-slate-400">
                          {item.inst3dNetLots !== null ? '法人3日 ' : '法人 '}
                        </span>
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
                    ) : null}

                    {/* 量價狀態標籤 */}
                    {signal.volumePrice && (
                      <span
                        className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                          signal.volumePrice.tone === 'warning'
                            ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                            : signal.volumePrice.tone === 'positive'
                              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                              : 'border-slate-700 bg-slate-800/80 text-slate-300'
                        }`}
                      >
                        {signal.volumePrice.label}
                      </span>
                    )}

                    {/* 選填失效防守價 */}
                    {item.invalidationPrice !== null && item.invalidationPrice > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-300 tabular-nums">
                        <ShieldAlert className="h-3 w-3" />
                        <span>失效價 {formatPrice(item.invalidationPrice)}</span>
                      </span>
                    )}
                  </div>

                  {/* 價位三欄 */}
                  <div className="mt-3.5 grid grid-cols-3 gap-2">
                    <div className="rounded-xl border border-sky-500/20 bg-sky-500/5 px-2.5 py-2">
                      <div className="text-[11px] font-medium text-sky-300/90">進場價</div>
                      <div className="mt-0.5 font-mono text-sm font-bold text-slate-100 tabular-nums">
                        {formatPrice(item.entryPrice)}
                      </div>
                      {entryDist && (
                        <div className="font-mono text-[10px] text-slate-400">{entryDist}</div>
                      )}
                    </div>

                    <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-2.5 py-2">
                      <div className="text-[11px] font-medium text-emerald-300/90">停利價</div>
                      <div className="mt-0.5 font-mono text-sm font-bold text-slate-100 tabular-nums">
                        {formatPrice(item.takeProfitPrice)}
                      </div>
                      {tpDist && (
                        <div className="font-mono text-[10px] text-slate-400">{tpDist}</div>
                      )}
                    </div>

                    <div className="rounded-xl border border-rose-500/20 bg-rose-500/5 px-2.5 py-2">
                      <div className="text-[11px] font-medium text-rose-300/90">停損價</div>
                      <div className="mt-0.5 font-mono text-sm font-bold text-slate-100 tabular-nums">
                        {formatPrice(item.stopLossPrice)}
                      </div>
                      {slDist && (
                        <div className="font-mono text-[10px] text-slate-400">{slDist}</div>
                      )}
                    </div>
                  </div>

                  {/* 備註 */}
                  {item.note && (
                    <div className="mt-3 flex items-start gap-1.5 rounded-lg bg-slate-900/70 px-2.5 py-2 text-xs text-slate-300">
                      <StickyNote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <span className="leading-relaxed break-words">{item.note}</span>
                    </div>
                  )}

                  {/* 已通知狀態列 */}
                  {item.notifiedStatus && (
                    <div
                      className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="flex items-center gap-1.5 text-xs text-amber-200 min-w-0">
                        <BellRing className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                        <span className="truncate font-medium">
                          已通知：{item.notifiedStatus}
                        </span>
                        {item.lastNotifiedAt && (
                          <span className="hidden text-[11px] text-amber-300/70 sm:inline">
                            ({item.lastNotifiedAt})
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleReset(item.code)}
                        disabled={busyCode === `reset:${item.code}`}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/20 px-2.5 py-1 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/30 disabled:opacity-50"
                      >
                        {busyCode === `reset:${item.code}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <BellOff className="h-3.5 w-3.5" />
                        )}
                        <span>重置提醒</span>
                      </button>
                    </div>
                  )}

                  {/* 底部操作列 */}
                  <div
                    className="mt-3 flex items-center justify-between gap-2 border-t border-slate-800/80 pt-3"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        handleSelectCard(item);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                        isSelected
                          ? 'bg-sky-500/20 text-sky-300'
                          : 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                      }`}
                    >
                      <CandlestickChart className="h-3.5 w-3.5" />
                      <span>{isSelected ? '看圖中' : '切換 K 線'}</span>
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(item)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-800/60 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        <span>編輯價位</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDelete(item)}
                        disabled={busyCode === `del:${item.code}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
                      >
                        {busyCode === `del:${item.code}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                        <span>刪除</span>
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
