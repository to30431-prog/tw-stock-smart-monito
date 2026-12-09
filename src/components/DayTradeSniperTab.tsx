import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Clock,
  Crosshair,
  FlaskConical,
  Loader2,
  Lock,
  Radio,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  DEFAULT_FEE_DISCOUNT,
  DEFAULT_SNIPER_GAS_URL,
  evaluateTop3Candidates,
  fetchPreMarketTop3,
  fetchSniperFugleQuotes,
  getDemoSniperData,
  getTacticalClockState,
  loadDisciplineState,
  loadSniperSettings,
  saveDisciplineState,
  saveSniperSettings,
  type DisciplineState,
  type PreMarketCandidate,
  type SniperIntradayQuote,
  type SniperSettings,
  type TacticalClockState,
} from '../utils/daytradeSniper';
import { formatLots, formatPrice, formatSignedPct, formatTaipeiTime } from '../utils/stockHelpers';

const MAX_DAILY_TRADES = 2;
const CIRCUIT_BREAKER_LOSSES = 2;
const POLL_INTERVAL_MS = 5000;

export function DayTradeSniperTab() {
  const [settings, setSettings] = useState<SniperSettings>(() => loadSniperSettings());
  const [draftGasUrl, setDraftGasUrl] = useState<string>(settings.gasUrl);
  const [draftFeeDiscount, setDraftFeeDiscount] = useState<string>(String(settings.feeDiscount));
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [demoMode, setDemoMode] = useState(false);
  const [autoPoll, setAutoPoll] = useState(false);
  const [showTop3Details, setShowTop3Details] = useState(true);

  const [clock, setClock] = useState<TacticalClockState>(() => getTacticalClockState());
  const [discipline, setDiscipline] = useState<DisciplineState>(() => loadDisciplineState());

  const [candidates, setCandidates] = useState<PreMarketCandidate[]>([]);
  const [scanTime, setScanTime] = useState<string>('');
  const [quotesMap, setQuotesMap] = useState<Record<string, SniperIntradayQuote>>({});
  const [fugleConfigured, setFugleConfigured] = useState<boolean>(true);

  const [loadingGas, setLoadingGas] = useState(false);
  const [loadingQuotes, setLoadingQuotes] = useState(false);
  const [lastQuoteAt, setLastQuoteAt] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const candidatesRef = useRef<PreMarketCandidate[]>(candidates);
  const pollInFlightRef = useRef(false);

  useEffect(() => {
    candidatesRef.current = candidates;
  }, [candidates]);

  // 台北時間即時戰術時鐘（每秒更新，跨日自動重置紀律鎖）
  useEffect(() => {
    const id = window.setInterval(() => {
      const nextClock = getTacticalClockState();
      setClock(nextClock);
      setDiscipline((prev) => {
        if (prev.dateKey !== nextClock.taipeiDateKey) {
          return loadDisciplineState();
        }
        return prev;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // 抓取 Fugle 即時報價（僅針對 Top 3）
  const loadQuotesForCandidates = useCallback(async (targetList: PreMarketCandidate[]) => {
    if (targetList.length === 0) return;
    if (pollInFlightRef.current) return;
    pollInFlightRef.current = true;
    setLoadingQuotes(true);
    try {
      const res = await fetchSniperFugleQuotes(targetList);
      setFugleConfigured(res.configured);
      if (res.configured) {
        setQuotesMap(res.quotes);
        setLastQuoteAt(formatTaipeiTime());
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Fugle 即時報價抓取失敗');
    } finally {
      setLoadingQuotes(false);
      pollInFlightRef.current = false;
    }
  }, []);

  // 抓取盤前 Top 3 (GAS) 並立即拉一次 Fugle 即時報價
  const loadAllLive = useCallback(
    async (gasUrlOverride?: string) => {
      setLoadingGas(true);
      setErrorMsg(null);
      try {
        const res = await fetchPreMarketTop3(gasUrlOverride ?? settings.gasUrl);
        setCandidates(res.data);
        setScanTime(res.scanTime);
        if (res.data.length > 0) {
          await loadQuotesForCandidates(res.data);
        } else {
          setQuotesMap({});
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '讀取盤前 Top 3 GAS 資料失敗');
      } finally {
        setLoadingGas(false);
      }
    },
    [loadQuotesForCandidates, settings.gasUrl]
  );

  // 切換 Demo Mode 或首次進入分頁時載入資料
  useEffect(() => {
    if (demoMode) {
      setErrorMsg(null);
      const demo = getDemoSniperData();
      setCandidates(demo.candidates);
      setScanTime(demo.scanTime);
      setQuotesMap(demo.quotes);
      setFugleConfigured(true);
      setLastQuoteAt('09:05:00 (模擬)');
      return;
    }
    void loadAllLive();
  }, [demoMode, loadAllLive]);

  // 5 秒輪詢（僅在本分頁掛載、非 Demo 模式、開啟輪詢開關且分頁在前景時運作）
  useEffect(() => {
    if (!autoPoll || demoMode) return;

    let timerId: number | null = null;

    const startTimer = () => {
      if (timerId !== null) window.clearInterval(timerId);
      if (document.visibilityState !== 'visible') return;
      timerId = window.setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        const list = candidatesRef.current;
        if (list.length > 0) {
          void loadQuotesForCandidates(list);
        }
      }, POLL_INTERVAL_MS);
    };

    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') {
        if (timerId !== null) {
          window.clearInterval(timerId);
          timerId = null;
        }
      } else {
        const list = candidatesRef.current;
        if (list.length > 0) {
          void loadQuotesForCandidates(list);
        }
        startTimer();
      }
    };

    startTimer();
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      if (timerId !== null) window.clearInterval(timerId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [autoPoll, demoMode, loadQuotesForCandidates]);

  // 09:05 決策引擎計算結果
  const decision = useMemo(
    () => evaluateTop3Candidates(candidates, quotesMap, settings.feeDiscount),
    [candidates, quotesMap, settings.feeDiscount]
  );

  // Demo 模式顯示模擬的 09:05 黃金時段狀態
  const displayClock: TacticalClockState = useMemo(() => {
    if (!demoMode) return clock;
    return {
      phase: 'golden',
      taipeiTimeText: '09:05:00',
      taipeiDateKey: clock.taipeiDateKey,
      title: '黃金出手時段（模擬 09:05 模式）',
      subtitle: '已載入 3 檔擬真盤中報價（1 檔開低翻紅達標、1 檔乖離過大、1 檔跌破均價）',
      countdownSeconds: 4200,
      countdownText: '70:00',
    };
  }, [clock, demoMode]);

  const isCircuitBroken = discipline.consecutiveLosses >= CIRCUIT_BREAKER_LOSSES;
  const isTradeCapReached = discipline.tradesCount >= MAX_DAILY_TRADES;
  const isDisciplineLocked = isCircuitBroken || isTradeCapReached;

  const handleRecordWin = () => {
    const next: DisciplineState = {
      ...discipline,
      dateKey: clock.taipeiDateKey,
      tradesCount: discipline.tradesCount + 1,
      winsCount: discipline.winsCount + 1,
      consecutiveLosses: 0,
    };
    setDiscipline(next);
    saveDisciplineState(next);
  };

  const handleRecordLoss = () => {
    const next: DisciplineState = {
      ...discipline,
      dateKey: clock.taipeiDateKey,
      tradesCount: discipline.tradesCount + 1,
      lossesCount: discipline.lossesCount + 1,
      consecutiveLosses: discipline.consecutiveLosses + 1,
    };
    setDiscipline(next);
    saveDisciplineState(next);
  };

  const handleResetDiscipline = () => {
    const next: DisciplineState = {
      dateKey: clock.taipeiDateKey,
      tradesCount: 0,
      consecutiveLosses: 0,
      winsCount: 0,
      lossesCount: 0,
    };
    setDiscipline(next);
    saveDisciplineState(next);
  };

  const handleOpenSettings = () => {
    setDraftGasUrl(settings.gasUrl);
    setDraftFeeDiscount(String(settings.feeDiscount));
    setDrawerOpen(true);
  };

  const handleSaveSettings = () => {
    const parsedDiscount = Number(draftFeeDiscount);
    const safeDiscount =
      Number.isFinite(parsedDiscount) && parsedDiscount > 0 && parsedDiscount <= 1
        ? Number(parsedDiscount.toFixed(4))
        : DEFAULT_FEE_DISCOUNT;
    const safeUrl = draftGasUrl.trim() || DEFAULT_SNIPER_GAS_URL;

    const next: SniperSettings = {
      gasUrl: safeUrl,
      feeDiscount: safeDiscount,
    };
    const urlChanged = next.gasUrl !== settings.gasUrl;
    setSettings(next);
    saveSniperSettings(next);
    setDrawerOpen(false);

    if (urlChanged && !demoMode) {
      void loadAllLive(next.gasUrl);
    }
  };

  const handleManualRefresh = () => {
    if (demoMode) {
      const demo = getDemoSniperData();
      setCandidates(demo.candidates);
      setQuotesMap(demo.quotes);
      setLastQuoteAt('09:05:00 (模擬)');
      return;
    }
    if (candidates.length === 0) {
      void loadAllLive();
    } else {
      void loadQuotesForCandidates(candidates);
    }
  };

  // 戰術狀態條配色
  const phaseBannerStyle = useMemo(() => {
    switch (displayClock.phase) {
      case 'golden':
        return 'border-emerald-500/45 bg-emerald-950/35 text-emerald-100';
      case 'turbulence':
        return 'border-amber-500/45 bg-amber-950/30 text-amber-100';
      case 'pre_market':
        return 'border-sky-500/40 bg-sky-950/30 text-sky-100';
      case 'locked':
      default:
        return 'border-slate-700/80 bg-slate-900/75 text-slate-200';
    }
  }, [displayClock.phase]);

  const phaseDotStyle = useMemo(() => {
    switch (displayClock.phase) {
      case 'golden':
        return 'bg-emerald-400';
      case 'turbulence':
        return 'bg-amber-400';
      case 'pre_market':
        return 'bg-sky-400';
      case 'locked':
      default:
        return 'bg-slate-500';
    }
  }, [displayClock.phase]);

  const winner = decision.winner;

  return (
    <div className="space-y-4">
      {/* 1. 台北時間戰術狀態條 + 控制列 */}
      <section className={`rounded-2xl border p-4 shadow-lg transition ${phaseBannerStyle}`}>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-950/60 border border-white/10">
              {displayClock.phase === 'locked' ? (
                <Lock className="h-5 w-5 text-slate-400" />
              ) : (
                <Clock className="h-5 w-5 text-current" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-950/60 px-2.5 py-0.5 font-mono text-xs font-bold tracking-wider">
                  <span className={`h-2 w-2 rounded-full ${phaseDotStyle}`} />
                  台北 {displayClock.taipeiTimeText}
                </span>
                <h2 className="text-sm font-bold tracking-tight sm:text-base">
                  {displayClock.title}
                </h2>
                {displayClock.phase === 'turbulence' && displayClock.countdownText && (
                  <span className="rounded-lg bg-amber-500/20 px-2 py-0.5 font-mono text-xs font-bold text-amber-300 border border-amber-400/40">
                    倒數 {displayClock.countdownText}
                  </span>
                )}
                {demoMode && (
                  <span className="rounded-full bg-fuchsia-500/20 px-2.5 py-0.5 text-[11px] font-bold text-fuchsia-200 border border-fuchsia-400/40">
                    🧪 Demo Mode
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs opacity-80">{displayClock.subtitle}</p>
            </div>
          </div>

          {/* 右側控制按鈕群 */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Demo Mode 一鍵切換 */}
            <button
              type="button"
              onClick={() => setDemoMode((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                demoMode
                  ? 'border-fuchsia-400/60 bg-fuchsia-500/25 text-fuchsia-100 shadow-sm shadow-fuchsia-500/20'
                  : 'border-slate-700/80 bg-slate-950/60 text-slate-200 hover:border-slate-600 hover:text-white'
              }`}
            >
              <FlaskConical className="h-3.5 w-3.5" />
              <span>{demoMode ? '關閉模擬 09:05' : '模擬 09:05 測試'}</span>
            </button>

            {/* 5 秒輪詢開關 */}
            <button
              type="button"
              onClick={() => setAutoPoll((prev) => !prev)}
              disabled={demoMode}
              title={demoMode ? '模擬模式不需輪詢' : '每 5 秒自動更新 Top 3 富果即時報價'}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition disabled:opacity-45 ${
                autoPoll && !demoMode
                  ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                  : 'border-slate-700/80 bg-slate-950/60 text-slate-300 hover:border-slate-600 hover:text-white'
              }`}
            >
              <Radio className={`h-3.5 w-3.5 ${autoPoll && !demoMode ? 'animate-pulse text-emerald-400' : ''}`} />
              <span>5秒輪詢 {autoPoll && !demoMode ? 'ON' : 'OFF'}</span>
            </button>

            {/* 手動刷新 */}
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={loadingGas || loadingQuotes}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-950/60 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-500 hover:text-white disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loadingGas || loadingQuotes ? 'animate-spin text-sky-400' : ''}`}
              />
              <span>手動刷新</span>
            </button>

            {/* 設定抽屜 */}
            <button
              type="button"
              onClick={handleOpenSettings}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-950/60 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-500 hover:text-white"
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span>設定</span>
            </button>
          </div>
        </div>

        {/* 狀態元資訊 */}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/10 pt-2.5 text-[11px] opacity-80">
          <span>盤前掃描：{scanTime || '尚未載入'}</span>
          <span>報價更新：{lastQuoteAt || '—'}</span>
          <span>手續費設定：{(settings.feeDiscount * 10).toFixed(2).replace(/\.00$/, '')} 折（{settings.feeDiscount}）｜當沖稅 0.15%</span>
          {!fugleConfigured && !demoMode && (
            <span className="font-semibold text-amber-300">
              ⚠ 後端未偵測到 FUGLE_API_KEY，無法取得即時報價（可先開啟「模擬 09:05 測試」體驗）
            </span>
          )}
        </div>
      </section>

      {/* 錯誤提示 */}
      {errorMsg && !demoMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-xs text-rose-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadAllLive()}
            className="rounded-lg bg-rose-500/20 px-2.5 py-1 font-semibold text-rose-100 hover:bg-rose-500/30"
          >
            重新抓取 GAS
          </button>
        </div>
      )}

      {/* 紀律熔斷橫幅（若觸發則在主戰術卡上方強力警示） */}
      {isCircuitBroken && (
        <div className="flex items-start gap-3 rounded-2xl border-2 border-rose-500/80 bg-rose-950/70 p-4 text-rose-100 shadow-lg shadow-rose-950/50">
          <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-rose-400" />
          <div>
            <p className="text-sm font-bold text-rose-200">
              🚨 紅色熔斷鎖定已觸發（今日連續停損 {discipline.consecutiveLosses} 筆）
            </p>
            <p className="mt-0.5 text-xs text-rose-200/85">
              為防止情緒化報復交易，系統已鎖定今日出手權限。請立即關閉下單軟體，明天重新歸零再戰。
            </p>
          </div>
        </div>
      )}

      {/* 2. 主視覺戰術卡（Hero Card） */}
      <section className="rounded-2xl border border-slate-800 bg-[#0d1321] p-5 shadow-xl">
        {loadingGas && candidates.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-14 text-slate-400">
            <Loader2 className="mb-3 h-7 w-7 animate-spin text-sky-400" />
            <p className="text-sm font-medium">正在向 GAS 讀取盤前 Top 3 標的與富果即時報價...</p>
          </div>
        ) : winner && winner.riskCalc && winner.quote ? (
          <div className="space-y-5">
            {/* 頂部標的與總分 */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-xs font-bold text-emerald-300 border border-emerald-500/40">
                    <Crosshair className="h-3.5 w-3.5" />
                    09:05 唯一鎖定標的
                  </span>
                  <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-300">
                    {winner.candidate.market === 'OTC' ? '上櫃 OTC' : '上市 TSE'}
                  </span>
                  <span className="rounded-md bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-300 border border-sky-500/30">
                    盤前第 #{winner.candidate.rank} 名
                  </span>
                </div>

                <div className="mt-2.5 flex flex-wrap items-baseline gap-3">
                  <h3 className="text-3xl font-black tracking-tight text-white sm:text-4xl">
                    {winner.candidate.code} {winner.candidate.name}
                  </h3>
                  <span className="font-mono text-2xl font-bold text-sky-300">
                    {formatPrice(winner.quote.currentPrice)}
                  </span>
                  {winner.quote.changePct !== null && (
                    <span
                      className={`font-mono text-sm font-bold ${
                        winner.quote.changePct >= 0 ? 'text-rose-400' : 'text-emerald-400'
                      }`}
                    >
                      {formatSignedPct(winner.quote.changePct)}
                    </span>
                  )}
                </div>

                <p className="mt-1.5 text-sm font-semibold text-amber-300">
                  {winner.scenarioName}
                </p>
              </div>

              {/* 綜合戰術評分 */}
              <div className="flex shrink-0 items-center gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-950/25 px-4 py-3">
                <div>
                  <div className="text-[11px] font-medium text-emerald-300/80">決策總分</div>
                  <div className="font-mono text-2xl font-black text-emerald-300">
                    {winner.totalScore}
                  </div>
                </div>
                <div className="border-l border-emerald-500/20 pl-3 text-[11px] text-slate-300">
                  <div>盤前分數：{winner.candidate.preScore}</div>
                  <div className="text-emerald-300">劇本加分：+{winner.bonusScore}</div>
                </div>
              </div>
            </div>

            {/* 核心價位四格卡 */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {/* 建議進場區間 */}
              <div className="rounded-xl border border-sky-500/35 bg-sky-950/20 p-3.5">
                <div className="text-xs font-medium text-sky-300">建議進場區間</div>
                <div className="mt-1.5 font-mono text-xl font-black text-white">
                  {winner.entryRange
                    ? `${formatPrice(winner.entryRange.low)} ~ ${formatPrice(winner.entryRange.high)}`
                    : formatPrice(winner.riskCalc.entryPrice)}
                </div>
                <div className="mt-1 text-[11px] text-slate-400">
                  均價乖離 {winner.biasPct !== null ? `+${winner.biasPct.toFixed(2)}%` : '—'}（不追高）
                </div>
              </div>

              {/* 紅色硬性停損價 */}
              <div className="rounded-xl border border-rose-500/45 bg-rose-950/25 p-3.5">
                <div className="flex items-center justify-between text-xs font-semibold text-rose-300">
                  <span>硬性停損價（跌破即砍）</span>
                  <TrendingDown className="h-4 w-4 text-rose-400" />
                </div>
                <div className="mt-1.5 font-mono text-2xl font-black text-rose-400">
                  {formatPrice(winner.riskCalc.stopLoss)}
                </div>
                <div className="mt-1 text-[11px] text-rose-200/75">
                  單股風險 {winner.riskCalc.riskPerShare.toFixed(2)} 元（
                  {winner.scenarioId === 'A' ? 'min(昨收, VWAP)' : '日內均價 VWAP'}）
                </div>
              </div>

              {/* 綠色第一停利價 */}
              <div className="rounded-xl border border-emerald-500/45 bg-emerald-950/25 p-3.5">
                <div className="flex items-center justify-between text-xs font-semibold text-emerald-300">
                  <span>第一停利目標（1:1.8）</span>
                  <TrendingUp className="h-4 w-4 text-emerald-400" />
                </div>
                <div className="mt-1.5 font-mono text-2xl font-black text-emerald-400">
                  {formatPrice(winner.riskCalc.takeProfit)}
                </div>
                <div className="mt-1 text-[11px] text-emerald-200/75">
                  達標預估淨利 +NT$ {winner.riskCalc.estNetProfitNtd.toLocaleString('zh-TW')} / 張
                </div>
              </div>

              {/* 單張預估最大虧損（含稅費） */}
              <div className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-3.5">
                <div className="text-xs font-semibold text-amber-300">
                  1 張觸及停損預估最大虧損
                </div>
                <div className="mt-1.5 font-mono text-2xl font-black text-rose-300">
                  -NT$ {winner.riskCalc.maxLossNtd.toLocaleString('zh-TW')}
                </div>
                <div className="mt-1 text-[11px] text-slate-300">
                  價差 {winner.riskCalc.priceLossNtd.toLocaleString('zh-TW')} + 稅費{' '}
                  {winner.riskCalc.totalFeeTaxNtd.toLocaleString('zh-TW')} 元
                </div>
              </div>
            </div>

            {/* 即時盤口數據條 */}
            <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-800/90 bg-slate-950/60 p-3 text-center sm:grid-cols-6">
              <div>
                <div className="text-[10px] text-slate-400">昨收</div>
                <div className="font-mono text-xs font-bold text-slate-200">
                  {formatPrice(winner.candidate.prevClose)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">今開</div>
                <div className="font-mono text-xs font-bold text-slate-200">
                  {formatPrice(winner.quote.open)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">最高 / 最低</div>
                <div className="font-mono text-xs font-bold text-slate-200">
                  {formatPrice(winner.quote.high)} / {formatPrice(winner.quote.low)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">
                  均價 VWAP{winner.quote.isApproxVwap ? ' (估)' : ''}
                </div>
                <div className="font-mono text-xs font-bold text-amber-300">
                  {formatPrice(winner.quote.vwap)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">均價乖離</div>
                <div className="font-mono text-xs font-bold text-sky-300">
                  {winner.biasPct !== null ? `+${winner.biasPct.toFixed(2)}%` : '—'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">累計成交量</div>
                <div className="font-mono text-xs font-bold text-slate-200">
                  {formatLots(winner.quote.volumeLots)} 張
                </div>
              </div>
            </div>

            {isDisciplineLocked && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-950/40 px-3.5 py-2.5 text-xs font-medium text-rose-200">
                ⚠ 提醒：底部防衝動紀律鎖已啟動，本訊號僅供盤面觀察覆盤，請勿再下新單。
              </div>
            )}
          </div>
        ) : (
          /* 未達標盾牌卡片 */
          <div className="flex flex-col items-center justify-center rounded-xl border border-slate-800/80 bg-slate-950/50 px-4 py-10 text-center">
            <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-sky-500/30 bg-sky-500/10 text-sky-400">
              <ShieldCheck className="h-8 w-8" />
            </div>
            <h3 className="text-lg font-bold text-white sm:text-xl">
              今日無高勝率標的，系統建議空手觀望
            </h3>
            <p className="mt-2 max-w-md text-xs leading-relaxed text-slate-400">
              {candidates.length === 0
                ? '尚未從 GAS 取得盤前 Top 3 候選股。請確認 GAS 網址或點擊上方「模擬 09:05 測試」檢視流程。'
                : !decision.hasQuotes
                  ? '已取得盤前 Top 3 名單，等待開盤後富果即時報價回傳即可自動判定。'
                  : '盤前 Top 3 標的目前皆未同時滿足紅燈過濾與 A/B 高勝率劇本，空手也是一種頂級紀律。'}
            </p>
          </div>
        )}
      </section>

      {/* 3. 盤前 Top 3 淘汰明細（可折疊） */}
      <section className="overflow-hidden rounded-2xl border border-slate-800 bg-[#0d1321] shadow-lg">
        <button
          type="button"
          onClick={() => setShowTop3Details((prev) => !prev)}
          className="flex w-full items-center justify-between px-4 py-3.5 text-left transition hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-2.5">
            <span className="text-sm font-bold text-white">盤前 Top 3 淘汰明細</span>
            <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-300">
              {decision.evaluated.length} 檔
            </span>
          </div>
          {showTop3Details ? (
            <ChevronUp className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          )}
        </button>

        {showTop3Details && (
          <div className="divide-y divide-slate-800/80 border-t border-slate-800/80">
            {decision.evaluated.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-400">
                目前無盤前 Top 3 資料
              </div>
            ) : (
              decision.evaluated.map((item) => {
                const { candidate, quote } = item;
                const badgeClass =
                  item.status === 'winner'
                    ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                    : item.status === 'runner_up'
                      ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                      : item.status === 'waiting_quote'
                        ? 'border-slate-700 bg-slate-800/70 text-slate-300'
                        : 'border-rose-500/40 bg-rose-500/15 text-rose-300';

                return (
                  <div
                    key={candidate.code}
                    className={`p-4 transition ${
                      item.status === 'winner' ? 'bg-emerald-950/15' : ''
                    }`}
                  >
                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-slate-800 font-mono text-xs font-bold text-slate-200">
                          {candidate.rank}
                        </span>
                        <span className="font-mono text-sm font-bold text-white">
                          {candidate.code}
                        </span>
                        <span className="text-sm font-bold text-slate-100">{candidate.name}</span>
                        <span className="rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] text-slate-400">
                          {candidate.market}
                        </span>
                        <span className="rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                          盤前 {candidate.preScore}分
                          {item.bonusScore > 0 ? ` (+${item.bonusScore})` : ''}
                        </span>
                      </div>

                      <span
                        className={`inline-flex w-fit items-center rounded-full border px-2.5 py-0.5 text-xs font-bold ${badgeClass}`}
                      >
                        {item.badgeText}
                      </span>
                    </div>

                    <p className="mt-1.5 text-xs text-slate-300">{item.reason}</p>

                    <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-xl bg-slate-950/60 px-3 py-2 text-[11px] sm:grid-cols-6">
                      <div>
                        <span className="text-slate-500">昨收 </span>
                        <span className="font-mono font-semibold text-slate-200">
                          {formatPrice(candidate.prevClose)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">今開 </span>
                        <span className="font-mono font-semibold text-slate-200">
                          {formatPrice(quote?.open ?? null)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">現價 </span>
                        <span className="font-mono font-semibold text-white">
                          {formatPrice(quote?.currentPrice ?? null)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">均價 </span>
                        <span className="font-mono font-semibold text-amber-300">
                          {formatPrice(quote?.vwap ?? null)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">乖離 </span>
                        <span
                          className={`font-mono font-semibold ${
                            item.biasPct !== null && item.biasPct > 2.2
                              ? 'text-rose-400'
                              : item.biasPct !== null && item.biasPct < 0
                                ? 'text-rose-400'
                                : 'text-emerald-300'
                          }`}
                        >
                          {item.biasPct !== null
                            ? `${item.biasPct > 0 ? '+' : ''}${item.biasPct.toFixed(2)}%`
                            : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">成交 </span>
                        <span className="font-mono font-semibold text-slate-300">
                          {quote?.volumeLots != null
                            ? `${formatLots(quote.volumeLots)}張`
                            : `${candidate.amountBillion.toFixed(1)}億`}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </section>

      {/* 4. 底部防衝動紀律鎖 */}
      <section
        className={`rounded-2xl border p-4 shadow-lg ${
          isCircuitBroken
            ? 'border-rose-500/70 bg-rose-950/35'
            : isTradeCapReached
              ? 'border-amber-500/50 bg-amber-950/20'
              : 'border-slate-800 bg-[#0d1321]'
        }`}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Lock
                className={`h-4 w-4 ${
                  isCircuitBroken
                    ? 'text-rose-400'
                    : isTradeCapReached
                      ? 'text-amber-400'
                      : 'text-sky-400'
                }`}
              />
              <h3 className="text-sm font-bold text-white">防衝動紀律鎖</h3>
              <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-400">
                {discipline.dateKey}（每日自動歸零）
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              每日上限 {MAX_DAILY_TRADES} 筆出手；連續停損 {CIRCUIT_BREAKER_LOSSES} 筆即觸發紅色熔斷鎖定。
            </p>
          </div>

          {/* 數據計數器 */}
          <div className="flex items-center gap-3">
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2 text-center">
              <div className="text-[10px] text-slate-400">今日已出手</div>
              <div
                className={`font-mono text-lg font-black ${
                  isTradeCapReached ? 'text-amber-400' : 'text-white'
                }`}
              >
                {discipline.tradesCount} / {MAX_DAILY_TRADES}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2 text-center">
              <div className="text-[10px] text-slate-400">連續停損</div>
              <div
                className={`font-mono text-lg font-black ${
                  isCircuitBroken
                    ? 'text-rose-400'
                    : discipline.consecutiveLosses === 1
                      ? 'text-amber-300'
                      : 'text-emerald-400'
                }`}
              >
                {discipline.consecutiveLosses} / {CIRCUIT_BREAKER_LOSSES}
              </div>
            </div>
          </div>
        </div>

        {/* 操作按鈕 */}
        <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
          <button
            type="button"
            onClick={handleRecordWin}
            disabled={isDisciplineLocked}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <TrendingUp className="h-3.5 w-3.5" />
            <span>記錄獲利出場 (+1 筆)</span>
          </button>

          <button
            type="button"
            onClick={handleRecordLoss}
            disabled={isDisciplineLocked}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <TrendingDown className="h-3.5 w-3.5" />
            <span>記錄停損出場 (+1 筆｜連賠+1)</span>
          </button>

          <button
            type="button"
            onClick={handleResetDiscipline}
            className="ml-auto inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>重置今日紀錄</span>
          </button>
        </div>

        {isTradeCapReached && !isCircuitBroken && (
          <div className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-200">
            🔒 今日出手額度（2/2 筆）已用罄，請守住紀律停止開新倉。
          </div>
        )}
      </section>

      {/* 設定抽屜 (GAS URL + 手續費折數) */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-sm">
          <div className="flex h-full w-full max-w-md flex-col border-l border-slate-800 bg-[#0b1120] p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3.5">
              <div className="flex items-center gap-2">
                <Settings2 className="h-5 w-5 text-sky-400" />
                <h3 className="text-base font-bold text-white">當沖狙擊 09:05 設定</h3>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5 flex-1 space-y-5 overflow-y-auto">
              {/* GAS URL */}
              <div>
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-200">
                    盤前 Top 3 GAS API 網址
                  </label>
                  <button
                    type="button"
                    onClick={() => setDraftGasUrl(DEFAULT_SNIPER_GAS_URL)}
                    className="text-[11px] font-medium text-sky-400 hover:text-sky-300"
                  >
                    恢復預設網址
                  </button>
                </div>
                <textarea
                  rows={3}
                  value={draftGasUrl}
                  onChange={(e) => setDraftGasUrl(e.target.value)}
                  placeholder="https://script.google.com/macros/s/.../exec"
                  className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-slate-400">
                  請求時會自動附加防快取參數 <code className="text-sky-300">?t=timestamp</code> 與{' '}
                  <code className="text-sky-300">cache: &apos;no-store&apos;</code>。
                </p>
              </div>

              {/* 手續費折數 */}
              <div>
                <label className="text-xs font-semibold text-slate-200">
                  券商手續費折數（小數，預設 0.28 = 2.8 折）
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.05"
                  max="1"
                  value={draftFeeDiscount}
                  onChange={(e) => setDraftFeeDiscount(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white focus:border-sky-500 focus:outline-none"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[
                    { label: '0.28（2.8折）', val: '0.28' },
                    { label: '0.30（3折）', val: '0.3' },
                    { label: '0.60（6折）', val: '0.6' },
                    { label: '1.00（原價）', val: '1' },
                  ].map((preset) => (
                    <button
                      key={preset.val}
                      type="button"
                      onClick={() => setDraftFeeDiscount(preset.val)}
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:border-sky-500/60 hover:text-white"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-slate-400">
                  計算基準：買進與賣出手續費率 0.1425% × 折數，加上現股當沖證交稅減半 0.15%。
                </p>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-end gap-2 border-t border-slate-800 pt-4">
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSaveSettings}
                className="rounded-xl bg-sky-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-sky-400"
              >
                儲存並套用
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
