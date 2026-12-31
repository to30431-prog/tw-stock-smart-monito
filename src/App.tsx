import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Crosshair,
  LineChart,
  Loader2,
  RefreshCw,
  Settings,
  Sparkles,
} from 'lucide-react';
import { fetchAndMergeFugleQuotes } from './api/fugleApi';
import {
  DEFAULT_SETTINGS,
  deleteStock,
  fetchAllData,
  refreshFundamentals,
  refreshWatchlistQuotes,
  resetAlert,
  updateSettings,
  upsertStock,
} from './api/gasApi';
import { CandidatesTab } from './components/CandidatesTab';
import { DayTradeSniperTab } from './components/DayTradeSniperTab';
import { SettingsTab } from './components/SettingsTab';
import { WatchlistTab } from './components/WatchlistTab';
import {
  formatTaipeiTime,
  isIndexCode,
  isTaiwanMarketOpen,
  normalizeStockCode,
} from './utils/stockHelpers';
import type {
  CandidateItem,
  SelectedChartStock,
  SettingsData,
  TabKey,
  UpsertStockPayload,
  WatchlistItem,
} from './types';

interface ToastMessage {
  type: 'success' | 'error';
  text: string;
}

const NAV_ITEMS: { key: TabKey; label: string; shortLabel: string; icon: typeof LineChart }[] = [
  { key: 'watchlist', label: '我的追蹤與圖表', shortLabel: '自選看盤', icon: LineChart },
  { key: 'daytrade', label: '🎯 當沖狙擊 09:05', shortLabel: '當沖狙擊', icon: Crosshair },
  { key: 'candidates', label: '低基期潛力股', shortLabel: '潛力名單', icon: Sparkles },
  { key: 'settings', label: '篩選與通知設定', shortLabel: '參數設定', icon: Settings },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('watchlist');
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([]);
  const [candidates, setCandidates] = useState<CandidateItem[]>([]);
  const [settings, setSettings] = useState<SettingsData>(DEFAULT_SETTINGS);
  const [selectedStock, setSelectedStock] = useState<SelectedChartStock | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshingFundamentals, setRefreshingFundamentals] = useState(false);
  const [isMarketOpen, setIsMarketOpen] = useState<boolean>(() => isTaiwanMarketOpen());
  const [isLiveMonitoring, setIsLiveMonitoring] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string>('');
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const silentPollingInFlightRef = useRef(false);
  const watchlistRef = useRef<WatchlistItem[]>(watchlist);

  useEffect(() => {
    watchlistRef.current = watchlist;
  }, [watchlist]);

  const showToast = useCallback((type: ToastMessage['type'], text: string) => {
    setToast({ type, text });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const loadAll = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    setError(null);
    try {
      const data = await fetchAllData();
      let finalWatchlist = data.watchlist;

      // 若後端已設定 FUGLE_API_KEY，初次載入亦即時覆蓋為富果最新成交價與漲跌幅
      if (finalWatchlist.length > 0) {
        try {
          const fugle = await fetchAndMergeFugleQuotes(finalWatchlist);
          if (fugle.configured && fugle.updatedCount > 0) {
            finalWatchlist = fugle.items;
          }
        } catch {
          // 富果異常時靜默保留 GAS 報價，不影響載入
        }
      }

      setWatchlist(finalWatchlist);
      setCandidates(data.candidates);
      setSettings(data.settings);
      setLastUpdated(formatTaipeiTime());

      setSelectedStock((prev) => {
        if (prev) return prev;
        if (finalWatchlist.length > 0) {
          const first = finalWatchlist[0];
          return { market: first.market, code: first.code, name: first.name };
        }
        return null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : '無法連線至後端資料庫');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll(true);
  }, [loadAll]);

  // 盤中（週一至週五 09:00–13:35 台北時間）且位於自選看盤頁前景時，每 15 秒靜默更新追蹤清單
  useEffect(() => {
    const POLL_INTERVAL_MS = 15000;
    let timerId: number | null = null;

    const clearPollTimer = () => {
      if (timerId !== null) {
        window.clearInterval(timerId);
        timerId = null;
      }
      setIsLiveMonitoring(false);
    };

    const runSilentRefresh = async () => {
      const openNow = isTaiwanMarketOpen();
      setIsMarketOpen(openNow);
      if (!openNow) {
        clearPollTimer();
        return;
      }
      if (document.visibilityState !== 'visible') return;
      if (silentPollingInFlightRef.current) return;

      silentPollingInFlightRef.current = true;
      try {
        // 優先呼叫富果即時報價；若未設定或無回傳再安全回退至 GAS 後端報價
        const currentList = watchlistRef.current;
        let updatedViaFugle = false;
        if (currentList.length > 0) {
          try {
            const fugle = await fetchAndMergeFugleQuotes(currentList);
            if (fugle.configured && fugle.updatedCount > 0) {
              setWatchlist(fugle.items);
              setLastUpdated(formatTaipeiTime());
              updatedViaFugle = true;
            }
          } catch {
            // 富果異常時自動回退至 GAS
          }
        }

        if (!updatedViaFugle) {
          const updated = await refreshWatchlistQuotes();
          // 若後端 MIS 無 IX0001/IX0043 報價，保留既有富果指數點數不被 null 覆蓋
          const prevMap = new Map(currentList.map((i) => [i.code, i]));
          setWatchlist(
            updated.map((item) => {
              if (isIndexCode(item.code) && item.currentPrice === null) {
                const prev = prevMap.get(item.code);
                if (prev && prev.currentPrice !== null) {
                  return {
                    ...item,
                    currentPrice: prev.currentPrice,
                    change: prev.change,
                    changePct: prev.changePct,
                  };
                }
              }
              return item;
            })
          );
          setLastUpdated(formatTaipeiTime());
        }
      } catch {
        // 背景靜默刷新失敗不彈 Toast，避免干擾操作
      } finally {
        silentPollingInFlightRef.current = false;
      }
    };

    const startPollingIfEligible = (fetchImmediately: boolean) => {
      clearPollTimer();
      const openNow = isTaiwanMarketOpen();
      setIsMarketOpen(openNow);

      if (activeTab !== 'watchlist' || document.visibilityState !== 'visible' || !openNow) {
        return;
      }

      if (fetchImmediately) {
        void runSilentRefresh();
      }
      setIsLiveMonitoring(true);
      timerId = window.setInterval(() => {
        void runSilentRefresh();
      }, POLL_INTERVAL_MS);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') {
        // 切背景、關分頁或手機鎖屏立即停止計時器
        clearPollTimer();
      } else {
        // 切回前景立即靜默抓一次並恢復 15 秒輪詢
        startPollingIfEligible(true);
      }
    };

    // 每 60 秒檢查一次是否跨越 09:00 / 13:35 盤中邊界（僅前景）
    const marketClockId = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const openNow = isTaiwanMarketOpen();
      setIsMarketOpen(openNow);
      if (openNow && activeTab === 'watchlist' && timerId === null) {
        startPollingIfEligible(true);
      } else if (!openNow && timerId !== null) {
        clearPollTimer();
      }
    }, 60000);

    startPollingIfEligible(false);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearPollTimer();
      window.clearInterval(marketClockId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [activeTab]);

  const handleRefreshQuotes = async () => {
    setRefreshing(true);
    try {
      const currentList = watchlistRef.current;
      if (currentList.length > 0) {
        try {
          const fugle = await fetchAndMergeFugleQuotes(currentList);
          if (fugle.configured && fugle.updatedCount > 0) {
            setWatchlist(fugle.items);
            setLastUpdated(formatTaipeiTime());
            showToast('success', '✅ 已刷新富果即時報價');
            return;
          }
        } catch {
          // 富果暫時無回應時安全回退至現有後端報價
        }
      }

      const updated = await refreshWatchlistQuotes();
      const prevMap = new Map(currentList.map((i) => [i.code, i]));
      setWatchlist(
        updated.map((item) => {
          if (isIndexCode(item.code) && item.currentPrice === null) {
            const prev = prevMap.get(item.code);
            if (prev && prev.currentPrice !== null) {
              return {
                ...item,
                currentPrice: prev.currentPrice,
                change: prev.change,
                changePct: prev.changePct,
              };
            }
          }
          return item;
        })
      );
      setLastUpdated(formatTaipeiTime());
      showToast('success', '已刷新即時報價');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '刷新報價失敗');
    } finally {
      setRefreshing(false);
    }
  };

  const handleRefreshFundamentals = async () => {
    if (refreshingFundamentals) return;
    setRefreshingFundamentals(true);
    try {
      const result = await refreshFundamentals();
      if (result.ok && result.watchlist) {
        setWatchlist(result.watchlist);
      } else {
        const fresh = await fetchAllData();
        setWatchlist(fresh.watchlist);
        setCandidates(fresh.candidates);
        setSettings(fresh.settings);
      }
      setLastUpdated(formatTaipeiTime());
      showToast('success', '✅ 基本面與燈號已更新');
    } catch (err) {
      const detail = err instanceof Error && err.message ? `（${err.message}）` : '';
      showToast('error', `❌ 基本面更新失敗，請稍後再試${detail}`);
    } finally {
      setRefreshingFundamentals(false);
    }
  };

  const handleUpsertStock = async (payload: UpsertStockPayload) => {
    try {
      await upsertStock(payload);
      const normalizedCode = normalizeStockCode(payload.code);
      // 已寫入後端後，重新拉取只是同步畫面；拉取失敗/逾時不可讓彈窗無限轉圈，
      // 也不可誤報儲存失敗（股票其實已加入）。失敗就先關窗提示稍後重新整理。
      try {
        const fresh = await fetchAllData();
        setWatchlist(fresh.watchlist);
        setCandidates(fresh.candidates);
        setSettings(fresh.settings);
        setLastUpdated(formatTaipeiTime());
        const matched = fresh.watchlist.find((item) => item.code === normalizedCode);
        setSelectedStock({
          market: matched?.market ?? payload.market,
          code: normalizedCode,
          name: matched?.name || payload.name.trim(),
        });
        showToast('success', `已儲存 ${matched?.name || payload.name || normalizedCode} 並同步最新價位`);
      } catch {
        setSelectedStock({
          market: payload.market,
          code: normalizedCode,
          name: payload.name.trim(),
        });
        showToast('success', `已加入追蹤 ${payload.name || normalizedCode}，畫面同步稍慢，重新整理即可看到`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '儲存股票失敗';
      showToast('error', msg);
      throw err;
    }
  };

  const handleDeleteStock = async (code: string) => {
    try {
      const normalizedCode = normalizeStockCode(code);
      await deleteStock(normalizedCode);
      // 強制重新呼叫 GET ?action=all 從試算表同步最新 watchlist
      const fresh = await fetchAllData();
      setWatchlist(fresh.watchlist);
      setCandidates(fresh.candidates);
      setSettings(fresh.settings);
      setLastUpdated(formatTaipeiTime());
      setSelectedStock((prev) => {
        if (!prev || prev.code !== normalizedCode) return prev;
        if (fresh.watchlist.length > 0) {
          const first = fresh.watchlist[0];
          return { market: first.market, code: first.code, name: first.name };
        }
        return null;
      });
      showToast('success', `已移除追蹤股票 ${normalizedCode}`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '刪除失敗');
    }
  };

  const handleResetAlert = async (code: string) => {
    try {
      await resetAlert(code);
      await loadAll(false);
      showToast('success', `已重置 ${code} 的到價提醒狀態`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '重置提醒失敗');
    }
  };

  const handleSaveSettings = async (nextSettings: SettingsData) => {
    try {
      await updateSettings(nextSettings);
      setSettings(nextSettings);
      showToast('success', '設定已成功寫回 Google 試算表');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : '儲存設定失敗');
    }
  };

  const handleViewCandidateChart = (stock: SelectedChartStock) => {
    setSelectedStock(stock);
    setActiveTab('watchlist');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const watchlistCodes = useMemo(
    () => new Set(watchlist.map((item) => item.code)),
    [watchlist]
  );

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 pb-24 md:pb-10">
      {/* 頂部導覽列 */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#090d16]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-md shadow-sky-500/20">
              <Activity className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold tracking-tight text-white sm:text-base">
                台股智能盯盤與低基期選股助手
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={`inline-block h-1.5 w-1.5 rounded-full ${
                      settings.enableAlert ? 'bg-emerald-500/80' : 'bg-slate-500'
                    }`}
                  />
                  <span>{settings.enableAlert ? '盤中提醒啟用中' : '盤中提醒已暫停'}</span>
                </span>

                <span className="text-slate-700">|</span>

                {isLiveMonitoring ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-emerald-300">
                    <span className="relative flex h-2 w-2">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                    </span>
                    <span>即時監視中</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-slate-400">
                    <span className="inline-block h-2 w-2 rounded-full bg-slate-600" />
                    <span>{isMarketOpen ? '提醒已啟用' : '盤後待機'}</span>
                  </span>
                )}

                {lastUpdated && <span className="hidden sm:inline">・更新於 {lastUpdated}</span>}
              </div>
            </div>
          </div>

          {/* 桌面版分頁切換 */}
          <nav className="hidden items-center gap-1 rounded-xl border border-slate-800 bg-[#0d1321] p-1 md:flex">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveTab(item.key)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                    active
                      ? 'bg-sky-500 text-slate-950 shadow-sm'
                      : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                  {item.key === 'candidates' && candidates.length > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                        active ? 'bg-slate-950/20 text-slate-950' : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {candidates.length}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* 重新載入按鈕 */}
          <button
            type="button"
            onClick={() => loadAll(false)}
            disabled={loading || refreshing}
            title="重新同步全部資料"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-[#0d1321] text-slate-300 transition hover:border-slate-700 hover:text-white disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-sky-400' : ''}`} />
          </button>
        </div>

        {/* 手機版頂部快速切換條（原本監控 ↔ 🎯 當沖狙擊 09:05） */}
        <div className="mx-auto max-w-6xl border-t border-slate-800/70 px-4 py-2 md:hidden">
          <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-800 bg-[#0d1321] p-1">
            <button
              type="button"
              onClick={() => setActiveTab('watchlist')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                activeTab !== 'daytrade'
                  ? 'bg-sky-500 text-slate-950 shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <LineChart className="h-3.5 w-3.5" />
              <span>自選波段監控</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('daytrade')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                activeTab === 'daytrade'
                  ? 'bg-emerald-500 text-slate-950 shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Crosshair className="h-3.5 w-3.5" />
              <span>🎯 當沖狙擊 09:05</span>
            </button>
          </div>
        </div>
      </header>

      {/* Toast 通知 */}
      {toast && (
        <div className="fixed left-1/2 top-16 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2">
          <div
            className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-medium shadow-xl backdrop-blur-md ${
              toast.type === 'success'
                ? 'border-emerald-500/40 bg-emerald-950/90 text-emerald-200'
                : 'border-rose-500/40 bg-rose-950/90 text-rose-200'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            )}
            <span className="truncate">{toast.text}</span>
          </div>
        </div>
      )}

      {/* 主要內容區 */}
      <main className="mx-auto max-w-6xl px-4 pt-4">
        {error && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3.5 text-sm text-rose-200">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => loadAll(true)}
              className="rounded-lg bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-100 transition hover:bg-rose-500/30"
            >
              重新連線
            </button>
          </div>
        )}

        {activeTab === 'daytrade' ? (
          <DayTradeSniperTab />
        ) : loading ? (
          <div className="flex flex-col items-center justify-center py-24 text-slate-400">
            <Loader2 className="mb-3 h-8 w-8 animate-spin text-sky-400" />
            <p className="text-sm font-medium">正在同步台股追蹤清單與潛力股資料...</p>
          </div>
        ) : (
          <>
            {activeTab === 'watchlist' && (
              <WatchlistTab
                watchlist={watchlist}
                candidates={candidates}
                selectedStock={selectedStock}
                onSelectStock={setSelectedStock}
                refreshing={refreshing}
                refreshingFundamentals={refreshingFundamentals}
                isMarketOpen={isMarketOpen}
                isLiveMonitoring={isLiveMonitoring}
                lastUpdated={lastUpdated}
                onRefreshQuotes={handleRefreshQuotes}
                onRefreshFundamentals={handleRefreshFundamentals}
                onUpsertStock={handleUpsertStock}
                onDeleteStock={handleDeleteStock}
                onResetAlert={handleResetAlert}
              />
            )}

            {activeTab === 'candidates' && (
              <CandidatesTab
                candidates={candidates}
                watchlistCodes={watchlistCodes}
                onQuickAdd={handleUpsertStock}
                onViewChart={handleViewCandidateChart}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsTab settings={settings} onSaveSettings={handleSaveSettings} />
            )}
          </>
        )}
      </main>

      {/* 手機版底部固定導覽列（單手操作友善） */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-800/90 bg-[#0b1120]/95 backdrop-blur-md pb-safe md:hidden">
        <div className="grid grid-cols-4">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className={`relative flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-semibold transition ${
                  active ? 'text-sky-400' : 'text-slate-400 active:text-slate-200'
                }`}
              >
                {active && (
                  <span className="absolute top-0 h-0.5 w-12 rounded-full bg-sky-400" />
                )}
                <div className="relative">
                  <Icon className="h-5 w-5" />
                  {item.key === 'candidates' && candidates.length > 0 && (
                    <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-bold text-slate-950">
                      {candidates.length}
                    </span>
                  )}
                </div>
                <span>{item.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
