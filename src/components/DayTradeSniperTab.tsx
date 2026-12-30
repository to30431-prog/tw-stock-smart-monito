import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudLightning,
  CloudSun,
  Crosshair,
  Database,
  FlaskConical,
  Loader2,
  Lock,
  Radio,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sun,
  TrendingDown,
  TrendingUp,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import {
  classifyMarketClimate,
  clearSniperHistory,
  computeWinRateScore,
  winRateGradeLabel,
  DEFAULT_FEE_DISCOUNT,
  DEFAULT_MAX_LOSS_PER_TRADE_NTD,
  DEFAULT_MAX_PRICE,
  DEFAULT_MAX_STOPLOSS_DIST_PCT,
  DEFAULT_MIN_EARLY_VOL_RATIO_PCT,
  DEFAULT_MIN_STOPLOSS_DIST_PCT,
  DEFAULT_SNIPER_SETTINGS,
  evaluateAt0905,
  evaluateRescanBreakout,
  getTaipeiElapsedMarketMinutes,
  fetchMarketClimateThrottled,
  fetchPreMarketTop5,
  fetchSniperFugleQuotes,
  getDemoSniperData,
  getTacticalClockState,
  insertSniperHistoryRecordIfAbsent,
  isAfter1015Taipei,
  loadDisciplineState,
  loadSniperHistory,
  loadSniperSettings,
  mergeQuotesWithVwapSmoothing,
  MIN_EST_VOL_RATIO,
  MIN_INTRADAY_VOLUME_LOTS,
  PREMARKET_SCAN_ENDPOINT,
  saveDisciplineState,
  saveSniperHistory,
  saveSniperSettings,
  syncPathLogToCloud,
  updateSniperHistoryPaths,
  upsertSniperHistoryRecord,
  type DisciplineState,
  type MarketClimateInfo,
  type PreMarketCandidate,
  type RealtimeQuoteSource,
  type SniperHistoryRecord,
  type SniperIntradayQuote,
  type SniperSettings,
  type TacticalClockState,
} from '../utils/daytradeSniper';
import {
  appendQuoteSnapshots,
  buildDemoSnapshotMap,
  evaluateDualTimeframeSignal,
  isInGoldenWindowTaipei,
  MAX_SNAPSHOTS_PER_STOCK,
  playSignalChime,
  sendBrowserSignalNotification,
  SIGNAL_COOLDOWN_MS,
  type DualTimeframeSignalResult,
  type SignalAlertRecord,
  type SnapshotBufferMap,
} from '../utils/dualTimeframeSignal';
import {
  formatLots,
  formatPrice,
  formatSignedPct,
  formatTaipeiTime,
  normalizeStockCode,
} from '../utils/stockHelpers';

const MAX_DAILY_TRADES = 2;
const CIRCUIT_BREAKER_LOSSES = 2;
const POLL_INTERVAL_MS = 15000; // 15 秒輪詢（富果免費60次/分，server端25秒快取共用，兩邊同時開不超額）

/**
 * 分組分析欄位（2026-12-28 檢討補齊）：觸發當下把量比/乖離/前日漲幅/開盤型態
 * 一起存進歷史並上傳雲端，之後才能依條件分組算勝率與期望值。
 */
function buildTriggerFeatures(item: {
  candidate: PreMarketCandidate;
  quote: SniperIntradayQuote | null;
  biasPct: number | null;
  estVolRatio: number | null;
  earlyVolRatioPct: number | null;
  intradayAmpPct: number | null;
  stopLossDistPct: number | null;
  nearVwapWatch?: boolean;
  scenarioCTailwindCandidate?: boolean;
  openingPatternApprox?: SniperHistoryRecord['openingPatternApprox'];
  dbestCandidate?: boolean;
  scenarioId?: SniperHistoryRecord['scenarioId'];
}): Partial<SniperHistoryRecord> {
  const q = item.quote;
  const prevClose = item.candidate.prevClose > 0 ? item.candidate.prevClose : q?.prevClose ?? null;
  const openVsPrevClosePct =
    q?.open != null && prevClose
      ? Number((((q.open - prevClose) / prevClose) * 100).toFixed(2))
      : null;
  const elapsedMinutesAtTrigger = getTaipeiElapsedMarketMinutes();
  // 勝率評分（議會推薦）：6 項等權重、觀察等級，資金族群 unknown 中性分不假造
  const score = computeWinRateScore({
    scenarioId: item.scenarioId ?? null,
    estVolRatio: item.estVolRatio,
    earlyVolRatioPct: item.earlyVolRatioPct,
    biasPct: item.biasPct,
    openVsPrevClosePct,
    elapsedMinutesAtTrigger,
  });
  return {
    biasPct: item.biasPct,
    estVolRatio: item.estVolRatio,
    earlyVolRatioPct: item.earlyVolRatioPct,
    prevDayChangePct: item.candidate.dayChangePct,
    openVsPrevClosePct,
    triggerChangePct: q?.changePct ?? null,
    vwapAtTrigger: q?.vwap ?? null,
    intradayAmpPct: item.intradayAmpPct,
    stopLossDistPct: item.stopLossDistPct,
    preScore: item.candidate.preScore,
    candidateRank: item.candidate.rank,
    isEtf: /^00/.test(normalizeStockCode(item.candidate.code)),
    excludeFromStats:
      /^00/.test(normalizeStockCode(item.candidate.code)) ||
      (item.stopLossDistPct ?? 0) > 1.2,
    excludeReason: /^00/.test(normalizeStockCode(item.candidate.code))
      ? 'ETF'
      : (item.stopLossDistPct ?? 0) > 1.2
        ? '停損距>1.2%'
        : null,
    nearVwapWatch: item.nearVwapWatch ?? false,
    tailwindCandidate: item.scenarioCTailwindCandidate ?? false,
    quoteApproxVwap: q?.isApproxVwap ?? false,
    elapsedMinutesAtTrigger,
    ...score,
    newsSentimentTag: 'unknown',
    dayTradingRatioPct: null,
    openingPatternApprox: item.openingPatternApprox ?? null,
    dbestCandidate: item.dbestCandidate ?? false,
    dbestTakeProfit:
      item.dbestCandidate && q?.currentPrice != null
        ? Number((q.currentPrice * (1 - 2.5 / 100)).toFixed(2))
        : null,
    dbestStopLoss:
      item.dbestCandidate && q?.currentPrice != null
        ? Number((q.currentPrice * (1 + 1.0 / 100)).toFixed(2))
        : null,
    dbestWindowMinutes: item.dbestCandidate ? 60 : null,
    dbestPctbKnown: false,
  };
}

function winRateScoreText(item: {
  candidate: PreMarketCandidate;
  quote: SniperIntradayQuote | null;
  biasPct: number | null;
  estVolRatio: number | null;
  earlyVolRatioPct: number | null;
  scenarioId?: SniperHistoryRecord['scenarioId'];
}): string {
  const prevClose = item.candidate.prevClose > 0 ? item.candidate.prevClose : item.quote?.prevClose ?? null;
  const score = computeWinRateScore({
    scenarioId: item.scenarioId ?? null,
    estVolRatio: item.estVolRatio,
    earlyVolRatioPct: item.earlyVolRatioPct,
    biasPct: item.biasPct,
    openVsPrevClosePct:
      item.quote?.open != null && prevClose
        ? Number((((item.quote.open - prevClose) / prevClose) * 100).toFixed(2))
        : null,
    elapsedMinutesAtTrigger: getTaipeiElapsedMarketMinutes(),
  });
  return `勝率評分 ${score.winRateScore}（${winRateGradeLabel(score.winRateGrade)}・觀察等級，樣本累積中，未驗證不當進場指令）`;
}

export function DayTradeSniperTab() {
  const [settings, setSettings] = useState<SniperSettings>(() => loadSniperSettings());
  const [draftFeeDiscount, setDraftFeeDiscount] = useState<string>(String(settings.feeDiscount));
  const [draftMaxPrice, setDraftMaxPrice] = useState<string>(String(settings.maxPrice));
  const [draftMaxLoss, setDraftMaxLoss] = useState<string>(String(settings.maxLossPerTradeNtd));
  const [draftMaxStopDist, setDraftMaxStopDist] = useState<string>(
    String(settings.maxStopLossDistPct)
  );
  const [draftMinEarlyVol, setDraftMinEarlyVol] = useState<string>(
    String(settings.minEarlyVolRatioPct)
  );
  const [draftMinStopDist, setDraftMinStopDist] = useState<string>(
    String(settings.minStopLossDistPct)
  );
  const [draftScenarioBEnabled, setDraftScenarioBEnabled] = useState<boolean>(
    settings.scenarioBEnabled
  );
  const [historyRecords, setHistoryRecords] = useState<SniperHistoryRecord[]>(() =>
    loadSniperHistory()
  );
  const [showHistory, setShowHistory] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [demoMode, setDemoMode] = useState(false);
  const [demoPhase, setDemoPhase] = useState<'golden' | 'radar_watch'>('golden');
  const [autoPoll, setAutoPoll] = useState(false);
  const [showTop5Details, setShowTop5Details] = useState(true);

  const [clock, setClock] = useState<TacticalClockState>(() => getTacticalClockState());
  const [discipline, setDiscipline] = useState<DisciplineState>(() => loadDisciplineState());

  const [candidates, setCandidates] = useState<PreMarketCandidate[]>([]);
  const [scanTime, setScanTime] = useState<string>('');
  const [totalQualified, setTotalQualified] = useState<number>(0);
  const [quotesMap, setQuotesMap] = useState<Record<string, SniperIntradayQuote>>({});
  const [marketClimate, setMarketClimate] = useState<MarketClimateInfo | null>(null);
  const [fugleConfigured, setFugleConfigured] = useState<boolean>(true);

  const [loadingScan, setLoadingScan] = useState(false);
  const [loadingQuotes, setLoadingQuotes] = useState(false);
  const [lastQuoteAt, setLastQuoteAt] = useState<string>('');
  const [quoteSource, setQuoteSource] = useState<RealtimeQuoteSource | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // 雙週期（5分K方向＋1分K扣板機）輕量快照緩衝與訊號提示開關（純前端記憶體）
  const [snapshotsMap, setSnapshotsMap] = useState<SnapshotBufferMap>({});
  const [signalAlertEnabled, setSignalAlertEnabled] = useState<boolean>(true);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(false);
  const [recentAlerts, setRecentAlerts] = useState<SignalAlertRecord[]>([]);

  const candidatesRef = useRef<PreMarketCandidate[]>(candidates);
  const quotesMapRef = useRef<Record<string, SniperIntradayQuote>>(quotesMap);
  const pollInFlightRef = useRef(false);
  const signalCooldownRef = useRef<Map<string, number>>(new Map());
  const activeBullishCodesRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    candidatesRef.current = candidates;
  }, [candidates]);

  useEffect(() => {
    quotesMapRef.current = quotesMap;
  }, [quotesMap]);

  // 台北時間即時戰術時鐘（每秒更新，跨日自動重置紀律鎖，逾 10:15 自動暫停輪詢）
  useEffect(() => {
    const id = window.setInterval(() => {
      const nextClock = getTacticalClockState();
      setClock(nextClock);
      if (isAfter1015Taipei()) {
        setAutoPoll(false);
      }
      setDiscipline((prev) => {
        if (prev.dateKey !== nextClock.taipeiDateKey) {
          return loadDisciplineState();
        }
        return prev;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // 抓取即時報價（三層備援：Fugle → MIS → Yahoo；僅 Top 5 個股；大盤氣候獨立 60 秒節流快取）
  const loadQuotesForCandidates = useCallback(
    async (targetList: PreMarketCandidate[], forceClimate = false) => {
      if (pollInFlightRef.current) return;
      pollInFlightRef.current = true;
      setLoadingQuotes(true);
      try {
        const [quotesRes, climateRes] = await Promise.all([
          fetchSniperFugleQuotes(targetList),
          fetchMarketClimateThrottled(forceClimate),
        ]);
        const isConfigured = quotesRes.configured || climateRes.configured;
        setFugleConfigured(isConfigured);
        if (quotesRes.configured) {
          const nextQuotes = mergeQuotesWithVwapSmoothing(quotesMapRef.current, quotesRes.quotes);
          quotesMapRef.current = nextQuotes;
          setQuotesMap(nextQuotes);
          setSnapshotsMap((prev) => appendQuoteSnapshots(prev, nextQuotes));
          setLastQuoteAt(formatTaipeiTime());
          if (quotesRes.source !== 'none') {
            setQuoteSource(quotesRes.source);
          } else if (climateRes.source !== 'none') {
            setQuoteSource(climateRes.source);
          }
        }
        if (climateRes.configured) {
          setMarketClimate(climateRes.marketClimate);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '即時報價抓取失敗');
      } finally {
        setLoadingQuotes(false);
        pollInFlightRef.current = false;
      }
    },
    []
  );

  // 呼叫內建 Vercel API (/api/premarket-scan?maxPrice=...) 取得盤前 Top 5 並立即拉一次 Fugle 即時報價
  const loadAllLive = useCallback(
    async (maxPriceOverride?: number) => {
      setLoadingScan(true);
      setErrorMsg(null);
      try {
        const targetMaxPrice = maxPriceOverride ?? settings.maxPrice;
        const res = await fetchPreMarketTop5(targetMaxPrice);
        setCandidates(res.data);
        setScanTime(res.scanTime);
        setTotalQualified(res.totalQualified);
        await loadQuotesForCandidates(res.data);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '讀取內建盤前掃描 API 失敗');
      } finally {
        setLoadingScan(false);
      }
    },
    [loadQuotesForCandidates, settings.maxPrice]
  );

  // 切換 Demo Mode 或首次進入分頁時載入資料
  useEffect(() => {
    signalCooldownRef.current.clear();
    activeBullishCodesRef.current.clear();
    setRecentAlerts([]);

    if (demoMode) {
      setErrorMsg(null);
      const demo = getDemoSniperData();
      setCandidates(demo.candidates);
      setScanTime(demo.scanTime);
      setTotalQualified(demo.totalQualified);
      quotesMapRef.current = demo.quotes;
      setQuotesMap(demo.quotes);
      setSnapshotsMap(buildDemoSnapshotMap(demo.candidates, demo.quotes));
      setMarketClimate(demo.marketClimate);
      setFugleConfigured(true);
      setLastQuoteAt('09:10:00 (模擬)');
      setQuoteSource(null);
      setDemoPhase('golden');
      return;
    }
    setSnapshotsMap({});
    void loadAllLive();
  }, [demoMode, loadAllLive]);

  // 10 秒輪詢（限流保護：僅在本分頁掛載、非 Demo、分頁前景且台北時間 <= 10:15 時運作）
  useEffect(() => {
    if (!autoPoll || demoMode) return;

    let timerId: number | null = null;

    const clearTimer = () => {
      if (timerId !== null) {
        window.clearInterval(timerId);
        timerId = null;
      }
    };

    const canPollNow = () => !document.hidden && document.visibilityState === 'visible' && !isAfter1015Taipei();

    const startTimer = () => {
      clearTimer();
      if (!canPollNow()) {
        if (isAfter1015Taipei()) setAutoPoll(false);
        return;
      }
      timerId = window.setInterval(() => {
        if (!canPollNow()) {
          clearTimer();
          if (isAfter1015Taipei()) setAutoPoll(false);
          return;
        }
        const list = candidatesRef.current;
        if (list.length > 0) {
          void loadQuotesForCandidates(list, false);
        }
      }, POLL_INTERVAL_MS);
    };

    const handleVisibility = () => {
      if (document.hidden || document.visibilityState !== 'visible') {
        clearTimer();
      } else if (!isAfter1015Taipei()) {
        const list = candidatesRef.current;
        if (list.length > 0) {
          void loadQuotesForCandidates(list, false);
        }
        startTimer();
      } else {
        clearTimer();
        setAutoPoll(false);
      }
    };

    startTimer();
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearTimer();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [autoPoll, demoMode, loadQuotesForCandidates]);

  // 09:05 升級版決策引擎計算結果（Top 5 + 動態預估量比 + 最低振幅 + 停損與虧損濾網）
  const decision = useMemo(
    () =>
      evaluateAt0905(
        candidates,
        quotesMap,
        settings,
        demoMode ? (demoPhase === 'radar_watch' ? 7 : 10) : undefined,
        marketClimate?.status ?? null
      ),
    [candidates, quotesMap, settings, demoMode, demoPhase, marketClimate?.status]
  );

  // 劇本 C（逆勢強勢動能・咬一口就跑）觀察訊號：動能開盤 1–5 分鐘就衝，
  // 不綁 09:10 解鎖、亂流期（09:00–09:04）也立即顯示觸發價與出場紀律
  const scenarioCWatching = useMemo(
    () => decision.evaluated.filter((item) => item.scenarioId === 'C' && item.status === 'watching'),
    [decision.evaluated]
  );

  // 劇本 D（衝高回落／開低走低放空・咬一口就跑）觀察訊號：比照 C 即時顯示，不綁 09:10 解鎖
  const scenarioDWatching = useMemo(
    () => decision.evaluated.filter((item) => item.scenarioId === 'D' && item.status === 'watching'),
    [decision.evaluated]
  );

  // 09:30 二次掃描突破（2026-12-30 降級觀察記錄）：09:30–10:15 評估候選池 20 檔，
  // 找 09:12 後才突破均價爆量者；已觸發劇本 C 者排除，避免重複橫幅；最多 1 檔。
  const rescanBreakout = useMemo(() => {
    if (demoMode) return null;
    const excluded = new Set(
      scenarioCWatching.map((item) => normalizeStockCode(item.candidate.code))
    );
    return evaluateRescanBreakout(
      candidates,
      quotesMap,
      getTaipeiElapsedMarketMinutes(),
      excluded
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoMode, candidates, quotesMap, scenarioCWatching, clock.taipeiTimeText]);

  // Demo 模式預設模擬 09:10 已解鎖狀態（並支援切換檢視 09:05 觀察期）
  const displayClock: TacticalClockState = useMemo(() => {
    if (!demoMode) return clock;
    if (demoPhase === 'radar_watch') {
      return {
        phase: 'radar_watch',
        taipeiTimeText: '09:07:30',
        taipeiDateKey: clock.taipeiDateKey,
        title: '雷達鎖定觀察期（09:10 解鎖｜模擬）',
        subtitle: '09:05 雷達點名完成，先記住日內均價（VWAP）與早盤高點，靜待 09:10 解鎖進場',
        countdownSeconds: 150,
        countdownText: '02:30',
      };
    }
    return {
      phase: 'golden',
      taipeiTimeText: '09:10:00',
      taipeiDateKey: clock.taipeiDateKey,
      title: '黃金進場窗（模擬 09:10 已解鎖）',
      subtitle: '已載入 5 檔 <=200元 擬真報價，完整展示 09:10 解鎖、防追高乖離雷達與 4 大風控濾網',
      countdownSeconds: 3900,
      countdownText: '65:00',
    };
  }, [clock, demoMode, demoPhase]);

  const isCircuitBroken = discipline.consecutiveLosses >= CIRCUIT_BREAKER_LOSSES;
  const isTradeCapReached = discipline.tradesCount >= MAX_DAILY_TRADES;
  const isDisciplineLocked = isCircuitBroken || isTradeCapReached;
  const isMarketHeadwind = marketClimate?.status === 'headwind';
  const after1015 = !demoMode && isAfter1015Taipei();
  const isSessionLocked = after1015 || displayClock.phase === 'locked';
  const inGoldenWindow = demoMode ? demoPhase === 'golden' : isInGoldenWindowTaipei();

  // 雙週期（5分K方向＋1分K扣板機）即時訊號計算（純前端記憶體，零額度消耗）
  const dualSignalsMap = useMemo<Record<string, DualTimeframeSignalResult>>(() => {
    const result: Record<string, DualTimeframeSignalResult> = {};
    for (const item of decision.evaluated) {
      const code = normalizeStockCode(item.candidate.code);
      const snaps = snapshotsMap[code] ?? [];
      result[code] = evaluateDualTimeframeSignal(item, snaps, {
        inGoldenWindow,
        wasPreviouslyActive: activeBullishCodesRef.current.has(code),
      });
    }
    return result;
  }, [decision.evaluated, snapshotsMap, inGoldenWindow]);

  // 追蹤合格標的並於 09:10~10:15 黃金窗內觸發 90 秒去重訊號提醒
  useEffect(() => {
    for (const item of decision.evaluated) {
      const code = normalizeStockCode(item.candidate.code);
      if (item.status === 'winner' || item.status === 'runner_up') {
        activeBullishCodesRef.current.add(code);
      }
    }

    if (!inGoldenWindow) return;
    // 大盤逆風硬性鎖定進場：不發進場訊號提醒
    if (isMarketHeadwind) return;

    const nowMs = Date.now();
    const newlyTriggered: SignalAlertRecord[] = [];

    for (const item of decision.evaluated) {
      const code = normalizeStockCode(item.candidate.code);
      const sig = dualSignalsMap[code];
      if (!sig || !sig.oneMinSignal || !sig.oneMinMessage) continue;

      const cooldownKey = `${code}:${sig.oneMinSignal}`;
      const lastFiredAt = signalCooldownRef.current.get(cooldownKey) ?? 0;
      if (nowMs - lastFiredAt < SIGNAL_COOLDOWN_MS) continue;

      signalCooldownRef.current.set(cooldownKey, nowMs);

      const record: SignalAlertRecord = {
        id: `${cooldownKey}-${nowMs}`,
        code,
        name: item.candidate.name,
        signalType: sig.oneMinSignal,
        label: sig.oneMinLabel,
        message: sig.oneMinMessage,
        price: item.quote?.currentPrice ?? 0,
        vwap: item.quote?.vwap ?? 0,
        taipeiTimeText: sig.triggeredAt ?? displayClock.taipeiTimeText,
        timestampMs: nowMs,
      };
      newlyTriggered.push(record);
    }

    if (newlyTriggered.length > 0) {
      setRecentAlerts((prev) => [...newlyTriggered, ...prev].slice(0, 5));

      if (!demoMode) {
        for (const rec of newlyTriggered) {
          if (signalAlertEnabled) {
            sendBrowserSignalNotification(rec);
          }
          if (soundEnabled) {
            playSignalChime(rec.signalType);
          }
        }
      }
    }
  }, [
    decision.evaluated,
    dualSignalsMap,
    inGoldenWindow,
    demoMode,
    signalAlertEnabled,
    soundEnabled,
    displayClock.taipeiTimeText,
    isMarketHeadwind,
  ]);

  const handleToggleSignalAlert = () => {
    setSignalAlertEnabled((prev) => {
      const next = !prev;
      if (
        next &&
        typeof window !== 'undefined' &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'default'
      ) {
        void Notification.requestPermission().catch(() => {});
      }
      return next;
    });
  };

  const handleToggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      if (next) {
        playSignalChime('PULLBACK_REBOUND');
      }
      return next;
    });
  };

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
    setDraftFeeDiscount(String(settings.feeDiscount));
    setDraftMaxPrice(String(settings.maxPrice));
    setDraftMaxLoss(String(settings.maxLossPerTradeNtd));
    setDraftMaxStopDist(String(settings.maxStopLossDistPct));
    setDraftMinStopDist(String(settings.minStopLossDistPct));
    setDraftScenarioBEnabled(settings.scenarioBEnabled);
    setDraftMinEarlyVol(String(settings.minEarlyVolRatioPct));
    setDrawerOpen(true);
  };

  const handleResetDraftSettings = () => {
    setDraftFeeDiscount(String(DEFAULT_SNIPER_SETTINGS.feeDiscount));
    setDraftMaxPrice(String(DEFAULT_SNIPER_SETTINGS.maxPrice));
    setDraftMaxLoss(String(DEFAULT_SNIPER_SETTINGS.maxLossPerTradeNtd));
    setDraftMaxStopDist(String(DEFAULT_SNIPER_SETTINGS.maxStopLossDistPct));
    setDraftMinStopDist(String(DEFAULT_SNIPER_SETTINGS.minStopLossDistPct));
    setDraftScenarioBEnabled(DEFAULT_SNIPER_SETTINGS.scenarioBEnabled);
    setDraftMinEarlyVol(String(DEFAULT_SNIPER_SETTINGS.minEarlyVolRatioPct));
  };

  const handleSaveSettings = () => {
    const parsedDiscount = Number(draftFeeDiscount);
    const safeDiscount =
      Number.isFinite(parsedDiscount) && parsedDiscount > 0 && parsedDiscount <= 1
        ? Number(parsedDiscount.toFixed(4))
        : DEFAULT_FEE_DISCOUNT;

    const parsedMaxPrice = Number(draftMaxPrice);
    const safeMaxPrice =
      Number.isFinite(parsedMaxPrice) && parsedMaxPrice >= 0
        ? Math.round(parsedMaxPrice)
        : DEFAULT_MAX_PRICE;

    const parsedMaxLoss = Number(draftMaxLoss);
    const safeMaxLoss =
      Number.isFinite(parsedMaxLoss) && parsedMaxLoss > 0
        ? Math.round(parsedMaxLoss)
        : DEFAULT_MAX_LOSS_PER_TRADE_NTD;

    const parsedMaxStopDist = Number(draftMaxStopDist);
    const safeMaxStopDist =
      Number.isFinite(parsedMaxStopDist) && parsedMaxStopDist > 0
        ? Number(parsedMaxStopDist.toFixed(2))
        : DEFAULT_MAX_STOPLOSS_DIST_PCT;

    const parsedMinStopDist = Number(draftMinStopDist);
    const safeMinStopDist =
      Number.isFinite(parsedMinStopDist) && parsedMinStopDist >= 0
        ? Number(parsedMinStopDist.toFixed(2))
        : DEFAULT_MIN_STOPLOSS_DIST_PCT;

    const parsedMinEarlyVol = Number(draftMinEarlyVol);
    const safeMinEarlyVol =
      Number.isFinite(parsedMinEarlyVol) && parsedMinEarlyVol >= 0
        ? Number(parsedMinEarlyVol.toFixed(1))
        : DEFAULT_MIN_EARLY_VOL_RATIO_PCT;

    const maxPriceChanged = safeMaxPrice !== settings.maxPrice;
    const next: SniperSettings = {
      feeDiscount: safeDiscount,
      maxPrice: safeMaxPrice,
      maxLossPerTradeNtd: safeMaxLoss,
      maxStopLossDistPct: safeMaxStopDist,
      minStopLossDistPct: safeMinStopDist,
      scenarioBEnabled: draftScenarioBEnabled,
      minEarlyVolRatioPct: safeMinEarlyVol,
    };

    setSettings(next);
    saveSniperSettings(next);
    setDrawerOpen(false);

    // 修改單張股價上限後，立即重抓 /api/premarket-scan?maxPrice=...
    if (maxPriceChanged && !demoMode) {
      void loadAllLive(next.maxPrice);
    }
  };

  const handleManualRefresh = () => {
    if (demoMode) {
      const demo = getDemoSniperData();
      setCandidates(demo.candidates);
      setTotalQualified(demo.totalQualified);
      quotesMapRef.current = demo.quotes;
      setQuotesMap(demo.quotes);
      setSnapshotsMap(buildDemoSnapshotMap(demo.candidates, demo.quotes));
      setMarketClimate(demo.marketClimate);
      setLastQuoteAt('09:10:00 (模擬)');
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
      case 'radar_watch':
        return 'border-amber-400/60 bg-amber-950/40 text-amber-100';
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
      case 'radar_watch':
        return 'bg-amber-300 animate-pulse';
      case 'turbulence':
        return 'bg-amber-400';
      case 'pre_market':
        return 'bg-sky-400';
      case 'locked':
      default:
        return 'bg-slate-500';
    }
  }, [displayClock.phase]);

  // 大盤氣候橫幅樣式
  const climateBannerStyle = useMemo(() => {
    if (!marketClimate) {
      return 'border-slate-800 bg-[#0d1321] text-slate-300';
    }
    switch (marketClimate.status) {
      case 'tailwind':
        return 'border-emerald-500/40 bg-emerald-950/30 text-emerald-100';
      case 'choppy':
        return 'border-amber-500/45 bg-amber-950/30 text-amber-100';
      case 'headwind':
        return 'border-rose-500/65 bg-rose-950/45 text-rose-100';
    }
  }, [marketClimate]);

  const winner = decision.winner;
  const winnerDualSignal = winner
    ? dualSignalsMap[normalizeStockCode(winner.candidate.code)] ?? null
    : null;

  // 歷史紀錄：交易時段（觀察期/黃金窗）鎖定到標的就存一筆 App 訊號，
  // 方便日後驗證勝率；模擬模式與收工後不記錄，也不記錄實際交易。
  useEffect(() => {
    if (demoMode || !winner || !winner.riskCalc) return;
    if (displayClock.phase !== 'radar_watch' && displayClock.phase !== 'golden') return;
    const { records, changed } = upsertSniperHistoryRecord({
      dateKey: displayClock.taipeiDateKey,
      recordedAt: displayClock.taipeiTimeText,
      code: winner.candidate.code,
      name: winner.candidate.name,
      scenarioId: winner.scenarioId,
      scenarioName: winner.scenarioName,
      entryLow: winner.entryRange?.low ?? null,
      entryHigh: winner.entryRange?.high ?? null,
      stopLoss: winner.riskCalc.stopLoss,
      takeProfit: winner.riskCalc.takeProfit,
      totalScore: winner.totalScore,
      marketStatus: marketClimate?.status ?? null,
      marketLabel: marketClimate?.label ?? null,
      marketChangePct: marketClimate?.changePct ?? null,
      triggerPrice: winner.quote?.currentPrice ?? null,
      triggeredAtMs: Date.now(),
      pathOutcome: null,
      pathOutcomeAt: null,
      pathOutcomeMinutes: null,
      pathHigh20m: winner.quote?.currentPrice ?? null,
      pathLow20m: winner.quote?.currentPrice ?? null,
      pathLastTrackedAtMs: Date.now(),
      pathComplete: false,
      ...buildTriggerFeatures({ ...winner, scenarioId: winner.scenarioId }),
    });
    if (changed) setHistoryRecords(records);
  }, [demoMode, winner, displayClock.phase, displayClock.taipeiDateKey, displayClock.taipeiTimeText, marketClimate]);

  // 劇本 C／D 歷史紀錄：觀察模式也要累積樣本驗證，第一次觸發就存觸發價位，
  // 之後不覆蓋；開盤亂流期（09:00–09:04）觸發的也算。模擬模式不記錄。
  useEffect(() => {
    if (demoMode) return;
    if (
      displayClock.phase !== 'turbulence' &&
      displayClock.phase !== 'radar_watch' &&
      displayClock.phase !== 'golden'
    ) {
      return;
    }
    let latestRecords: SniperHistoryRecord[] | null = null;
    for (const item of [...scenarioCWatching, ...scenarioDWatching]) {
      if (!item.riskCalc) continue;
      const { records, changed } = insertSniperHistoryRecordIfAbsent({
        dateKey: displayClock.taipeiDateKey,
        recordedAt: displayClock.taipeiTimeText,
        code: item.candidate.code,
        name: item.candidate.name,
        scenarioId: item.scenarioId,
        scenarioName: item.scenarioName,
        entryLow: item.entryRange?.low ?? null,
        entryHigh: item.entryRange?.high ?? null,
        stopLoss: item.riskCalc.stopLoss,
        takeProfit: item.riskCalc.takeProfit,
        totalScore: item.totalScore,
        marketStatus: marketClimate?.status ?? null,
        marketLabel: marketClimate?.label ?? null,
        marketChangePct: marketClimate?.changePct ?? null,
        // 路徑記錄起點：觸發價與時間，之後 20 分鐘由報價追蹤先到停利/停損
        triggerPrice: item.quote?.currentPrice ?? null,
        triggeredAtMs: Date.now(),
        pathOutcome: null,
        pathOutcomeAt: null,
        pathOutcomeMinutes: null,
        pathHigh20m: item.quote?.currentPrice ?? null,
        pathLow20m: item.quote?.currentPrice ?? null,
        pathLastTrackedAtMs: Date.now(),
        pathComplete: false,
        scenarioSubtype:
          item.scenarioId === 'D'
            ? item.scenarioName?.includes('衝高回落')
              ? 'D1'
              : 'D2'
            : item.nearVwapWatch
              ? 'near_vwap'
              : null,
        ...buildTriggerFeatures({ ...item, scenarioId: item.scenarioId }),
      });
      if (changed) latestRecords = records;
    }
    if (latestRecords) setHistoryRecords(latestRecords);
  }, [
    demoMode,
    scenarioCWatching,
    scenarioDWatching,
    displayClock.phase,
    displayClock.taipeiDateKey,
    displayClock.taipeiTimeText,
    marketClimate,
  ]);

  // 二次掃描歷史紀錄：第一次觸發存觸發價位（劇本 R），之後不覆蓋，路徑比照 C 追蹤。
  useEffect(() => {
    if (demoMode || !rescanBreakout) return;
    if (displayClock.phase !== 'golden') return;
    const { records, changed } = insertSniperHistoryRecordIfAbsent({
      dateKey: displayClock.taipeiDateKey,
      recordedAt: displayClock.taipeiTimeText,
      code: rescanBreakout.candidate.code,
      name: rescanBreakout.candidate.name,
      scenarioId: 'R',
      scenarioName: '二次掃描觀察記錄｜09:30後突破均價・勝率驗證中・不當正式候選',
      entryLow: rescanBreakout.entryRange.low,
      entryHigh: rescanBreakout.entryRange.high,
      stopLoss: rescanBreakout.stopLoss,
      takeProfit: rescanBreakout.takeProfit,
      totalScore: rescanBreakout.candidate.preScore,
      marketStatus: marketClimate?.status ?? null,
      marketLabel: marketClimate?.label ?? null,
      marketChangePct: marketClimate?.changePct ?? null,
      triggerPrice: rescanBreakout.quote.currentPrice,
      triggeredAtMs: Date.now(),
      pathOutcome: null,
      pathOutcomeAt: null,
      pathOutcomeMinutes: null,
      pathHigh20m: rescanBreakout.quote.currentPrice,
      pathLow20m: rescanBreakout.quote.currentPrice,
      pathLastTrackedAtMs: Date.now(),
      pathComplete: false,
      ...buildTriggerFeatures({
        scenarioId: 'R',
        candidate: rescanBreakout.candidate,
        quote: rescanBreakout.quote,
        biasPct: rescanBreakout.biasPct,
        estVolRatio: rescanBreakout.estVolRatio,
        earlyVolRatioPct: rescanBreakout.earlyVolRatioPct,
        intradayAmpPct:
          rescanBreakout.quote.high != null &&
          rescanBreakout.quote.low != null &&
          rescanBreakout.candidate.prevClose > 0
            ? Number(
                (
                  ((rescanBreakout.quote.high - rescanBreakout.quote.low) /
                    rescanBreakout.candidate.prevClose) *
                  100
                ).toFixed(2)
              )
            : null,
        stopLossDistPct:
          rescanBreakout.quote.currentPrice != null
            ? Number(
                (
                  ((rescanBreakout.quote.currentPrice - rescanBreakout.stopLoss) /
                    rescanBreakout.quote.currentPrice) *
                  100
                ).toFixed(2)
              )
            : null,
      }),
    });
    if (changed) setHistoryRecords(records);
  }, [demoMode, rescanBreakout, displayClock.phase, displayClock.taipeiDateKey, displayClock.taipeiTimeText, marketClimate]);

  // 劇本 C/D/R 路徑追蹤：每次報價更新時，追蹤觸發後 20 分鐘最高/最低與先到停利/停損，
  // 結果回寫同一筆歷史紀錄。App 沒開或沒報價時不追蹤，欄位留空不假造。
  useEffect(() => {
    if (demoMode) return;
    const stored = loadSniperHistory();
    if (!stored.some((rec) => rec.scenarioId && !rec.pathComplete && rec.triggeredAtMs)) {
      return;
    }
    const { records, changed } = updateSniperHistoryPaths(
      stored,
      quotesMap,
      Date.now(),
      displayClock.taipeiTimeText
    );
    if (changed) {
      saveSniperHistory(records);
      setHistoryRecords(records);
    }
  }, [demoMode, quotesMap, displayClock.taipeiTimeText]);

  // 對照組近失記錄（2026-12-28 檢討新增，只記錄不顯示橫幅）：前日強勢＋爆量，
  // 但因乖離 >2.2% 禁追高、或跌破均價超過 -0.3% 被擋下者，記一筆劇本 N 並追蹤
  // 假設進場（+1.5% 停利 / -0.8% 停損）20 分鐘路徑，驗證門檻擋對還是擋錯。
  // 過去對照組靠助理人工記錄、無路徑先後，門檻比例一直算不準。
  useEffect(() => {
    if (demoMode) return;
    if (
      displayClock.phase !== 'turbulence' &&
      displayClock.phase !== 'radar_watch' &&
      displayClock.phase !== 'golden'
    ) {
      return;
    }
    let latestRecords: SniperHistoryRecord[] | null = null;
    for (const item of decision.evaluated) {
      if (item.status !== 'eliminated' || !item.quote?.currentPrice) continue;
      if (item.candidate.dayChangePct < 1.5) continue;
      if (item.estVolRatio === null || item.estVolRatio < MIN_EST_VOL_RATIO) continue;
      const bias = item.biasPct;
      if (bias === null || (bias <= 2.2 && bias >= -0.3)) continue;
      const price = item.quote.currentPrice;
      const { records, changed } = insertSniperHistoryRecordIfAbsent({
        dateKey: displayClock.taipeiDateKey,
        recordedAt: displayClock.taipeiTimeText,
        code: item.candidate.code,
        name: item.candidate.name,
        scenarioId: 'N',
        scenarioName: '對照組｜近失被門檻擋下（只記錄驗門檻）',
        entryLow: null,
        entryHigh: null,
        stopLoss: Number((price * 0.992).toFixed(2)),
        takeProfit: Number((price * 1.015).toFixed(2)),
        totalScore: item.totalScore,
        marketStatus: marketClimate?.status ?? null,
        marketLabel: marketClimate?.label ?? null,
        marketChangePct: marketClimate?.changePct ?? null,
        triggerPrice: price,
        triggeredAtMs: Date.now(),
        pathOutcome: null,
        pathOutcomeAt: null,
        pathOutcomeMinutes: null,
        pathHigh20m: price,
        pathLow20m: price,
        pathLastTrackedAtMs: Date.now(),
        pathComplete: false,
        scenarioSubtype: bias > 2.2 ? 'bias_over_2.2' : 'below_vwap_over_0.3',
        ...buildTriggerFeatures({ ...item, scenarioId: 'N' }),
      });
      if (changed) latestRecords = records;
    }
    if (latestRecords) setHistoryRecords(latestRecords);
  }, [demoMode, decision.evaluated, displayClock.phase, displayClock.taipeiDateKey, displayClock.taipeiTimeText, marketClimate]);

  // V轉做多＋A觀察版記錄（2026-12-28 議會執行，只記錄不上橫幅、不改鎖定）：
  // V：盤中跌深（低點相對昨收 ≤-2% 或曾跌破均價）後站回均價、量比≥2，09:30前為主。
  // A近失：開低後拉回（現價>開盤）但未站穩昨收或均價，沿用N對照組加subtype。
  // 同檔同日已觸發C/R/N者不重複記；追蹤假設進場+1.5%/-0.8%共20分鐘路徑。
  useEffect(() => {
    if (demoMode) return;
    if (
      displayClock.phase !== 'turbulence' &&
      displayClock.phase !== 'radar_watch' &&
      displayClock.phase !== 'golden'
    ) {
      return;
    }
    const elapsed = getTaipeiElapsedMarketMinutes();
    const existing = loadSniperHistory();
    const alreadyStrong = new Set(
      existing
        .filter((r) => r.dateKey === displayClock.taipeiDateKey && ['C', 'R', 'N'].includes(r.scenarioId ?? ''))
        .map((r) => normalizeStockCode(r.code))
    );
    let latestRecords: SniperHistoryRecord[] | null = null;
    for (const item of decision.evaluated) {
      const q = item.quote;
      if (!q?.currentPrice || !q.vwap || q.open === null || q.low === null) continue;
      if (item.estVolRatio === null || item.estVolRatio < MIN_EST_VOL_RATIO) continue;
      if (alreadyStrong.has(normalizeStockCode(item.candidate.code))) continue;
      const prevClose = item.candidate.prevClose > 0 ? item.candidate.prevClose : q.prevClose;
      if (!prevClose) continue;
      const price = q.currentPrice;
      const bias = item.biasPct;
      if (bias === null) continue;
      const lowVsPrevClosePct = ((q.low - prevClose) / prevClose) * 100;
      const isVTurn =
        elapsed <= 30 &&
        (lowVsPrevClosePct <= -2 || q.low < q.vwap) &&
        price >= q.vwap &&
        bias >= 0 &&
        bias <= 2.2 &&
        item.scenarioId !== 'C';
      const isANearMiss =
        !isVTurn &&
        q.open < prevClose &&
        price > q.open &&
        (price < prevClose || bias < 0) &&
        bias >= -0.3 &&
        bias <= 2.2;
      if (!isVTurn && !isANearMiss) continue;
      const { records, changed } = insertSniperHistoryRecordIfAbsent({
        dateKey: displayClock.taipeiDateKey,
        recordedAt: displayClock.taipeiTimeText,
        code: item.candidate.code,
        name: item.candidate.name,
        scenarioId: isVTurn ? 'V' : 'N',
        scenarioName: isVTurn
          ? 'V轉做多｜跌深站回均價（只記錄觀察）'
          : 'A觀察版｜開低翻紅未站穩（只記錄觀察）',
        entryLow: null,
        entryHigh: null,
        stopLoss: Number((price * 0.992).toFixed(2)),
        takeProfit: Number((price * 1.015).toFixed(2)),
        totalScore: item.totalScore,
        marketStatus: marketClimate?.status ?? null,
        marketLabel: marketClimate?.label ?? null,
        marketChangePct: marketClimate?.changePct ?? null,
        triggerPrice: price,
        triggeredAtMs: Date.now(),
        pathOutcome: null,
        pathOutcomeAt: null,
        pathOutcomeMinutes: null,
        pathHigh20m: price,
        pathLow20m: price,
        pathLastTrackedAtMs: Date.now(),
        pathComplete: false,
        scenarioSubtype: isVTurn ? 'v_turn' : 'a_near_miss',
        ...buildTriggerFeatures({ ...item, scenarioId: isVTurn ? 'V' : 'N' }),
      });
      if (changed) latestRecords = records;
    }
    if (latestRecords) setHistoryRecords(latestRecords);
  }, [demoMode, decision.evaluated, displayClock.phase, displayClock.taipeiDateKey, displayClock.taipeiTimeText, marketClimate]);

  // 路徑結果雲端上傳（2026-12-28 使用者同意）：觸發與路徑結果上傳雲端共用空間，
  // 助理收盤檢討直接讀回判定勝負；只含公開行情與 App 訊號，不含帳號/持股/交易。
  useEffect(() => {
    if (demoMode) return;
    void syncPathLogToCloud(loadSniperHistory());
  }, [demoMode, historyRecords]);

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
                {(displayClock.phase === 'turbulence' || displayClock.phase === 'radar_watch') &&
                  displayClock.countdownText && (
                    <span className="rounded-lg bg-amber-500/20 px-2 py-0.5 font-mono text-xs font-bold text-amber-300 border border-amber-400/40">
                      {displayClock.phase === 'radar_watch' ? '距 09:10 解鎖 ' : '距 09:05 點名 '}
                      {displayClock.countdownText}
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
              <span>{demoMode ? '關閉模擬 09:10' : '模擬 09:10 測試'}</span>
            </button>

            {/* 10 秒輪詢開關（逾 10:15 或背景自動省流暫停） */}
            <button
              type="button"
              onClick={() => {
                if (!after1015) setAutoPoll((prev) => !prev);
              }}
              disabled={demoMode || after1015}
              title={
                demoMode
                  ? '模擬模式不需輪詢'
                  : after1015
                    ? '台北時間已逾 10:15，自動省流暫停輪詢'
                    : '每 10 秒更新候選池報價（大盤氣候獨立 60 秒快取）'
              }
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition disabled:opacity-45 ${
                autoPoll && !demoMode && !after1015
                  ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                  : 'border-slate-700/80 bg-slate-950/60 text-slate-300 hover:border-slate-600 hover:text-white'
              }`}
            >
              <Radio
                className={`h-3.5 w-3.5 ${
                  autoPoll && !demoMode && !after1015 ? 'animate-pulse text-emerald-400' : ''
                }`}
              />
              <span>
                10 秒輪詢 {after1015 ? '已暫停' : autoPoll && !demoMode ? 'ON' : 'OFF'}
              </span>
            </button>

            {/* 手動刷新報價 */}
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={loadingScan || loadingQuotes}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-950/60 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-500 hover:text-white disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loadingScan || loadingQuotes ? 'animate-spin text-sky-400' : ''}`}
              />
              <span>手動刷新</span>
            </button>

            {/* 重新掃描盤前 Top 5 */}
            {!demoMode && (
              <button
                type="button"
                onClick={() => void loadAllLive()}
                disabled={loadingScan}
                title="重新呼叫內建 Vercel API 掃描上市＋上櫃最新每日行情"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-950/60 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-sky-500/60 hover:text-white disabled:opacity-50"
              >
                <Database className="h-3.5 w-3.5 text-sky-400" />
                <span>重掃候選池</span>
              </button>
            )}

            {/* 雙週期訊號提示開關（預設開啟；90 秒去重防洗版） */}
            <button
              type="button"
              onClick={handleToggleSignalAlert}
              title="開啟後於 09:10–10:15 偵測到 1 分 K 扣板機／轉弱訊號時顯示提醒（支援桌面通知，每檔同訊號 90 秒內不重複）"
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                signalAlertEnabled
                  ? 'border-sky-400/60 bg-sky-500/20 text-sky-100'
                  : 'border-slate-700/80 bg-slate-950/60 text-slate-400 hover:border-slate-600 hover:text-slate-200'
              }`}
            >
              {signalAlertEnabled ? (
                <Bell className="h-3.5 w-3.5 text-sky-300" />
              ) : (
                <BellOff className="h-3.5 w-3.5" />
              )}
              <span>訊號提示 {signalAlertEnabled ? 'ON' : 'OFF'}</span>
            </button>

            {/* 輕量 Web Audio 提示音開關（預設關閉，一鍵切換） */}
            <button
              type="button"
              onClick={handleToggleSound}
              title="切換訊號觸發時的輕量 Web Audio 提示音"
              className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold transition ${
                soundEnabled
                  ? 'border-amber-400/60 bg-amber-500/20 text-amber-100'
                  : 'border-slate-700/80 bg-slate-950/60 text-slate-400 hover:border-slate-600 hover:text-slate-200'
              }`}
            >
              {soundEnabled ? (
                <Volume2 className="h-3.5 w-3.5 text-amber-300" />
              ) : (
                <VolumeX className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">提示音</span>
            </button>

            {/* 風控與手續費設定抽屜 */}
            <button
              type="button"
              onClick={handleOpenSettings}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-950/60 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-500 hover:text-white"
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span>風控設定</span>
            </button>
          </div>
        </div>

        {/* 狀態與風控門檻元資訊 */}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/10 pt-2.5 text-[11px] opacity-85">
          <span>
            盤前掃描：{scanTime || '尚未載入'}
            {totalQualified > 0 ? `（符合條件 ${totalQualified} 檔 → 候選池 20 檔，09:05 依開盤量能遞補熱門 Top 5）` : ''}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span>報價更新：{lastQuoteAt || '—'}</span>
            {!demoMode && quoteSource && quoteSource !== 'none' && (
              <span
                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none ${
                  quoteSource === 'Fugle'
                    ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
                    : quoteSource === 'MIS備援'
                      ? 'border-amber-400/45 bg-amber-500/20 text-amber-200'
                      : 'border-orange-400/45 bg-orange-500/20 text-orange-200'
                }`}
              >
                [{quoteSource}]
              </span>
            )}
          </span>
          <span>
            風控：股價 {settings.maxPrice > 0 ? `≤${settings.maxPrice}元` : '不限'}｜單筆風險 ≤NT${' '}
            {settings.maxLossPerTradeNtd.toLocaleString('zh-TW')}｜停損距{' '}
            {settings.minStopLossDistPct}%~{settings.maxStopLossDistPct}%｜預估量比 ≥
            {MIN_EST_VOL_RATIO.toFixed(1)}x（≥{MIN_INTRADAY_VOLUME_LOTS}張）｜振幅 ≥1.8%｜劇本 B{' '}
            {settings.scenarioBEnabled ? '參與鎖定' : '觀察中'}｜劇本 C/R 已降級只記錄驗證（不當正式候選）｜劇本 D
            衝高回落／開低走低放空觀察中（咬一口就跑，放空風險較高）
          </span>
          {!fugleConfigured && !demoMode && (
            <span className="font-semibold text-amber-300">
              ⚠ 目前三層即時報價源（Fugle / MIS / Yahoo）暫時皆無回應（可先開啟「模擬 09:10 測試」體驗）
            </span>
          )}
        </div>
      </section>

      {/* 1.5 大盤氣候濾網橫幅（順風出手、逆風減碼） */}
      <section className={`rounded-2xl border px-4 py-3 shadow-md transition ${climateBannerStyle}`}>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2.5">
            {marketClimate?.status === 'headwind' ? (
              <CloudLightning className="h-5 w-5 shrink-0 text-rose-400" />
            ) : marketClimate?.status === 'choppy' ? (
              <CloudSun className="h-5 w-5 shrink-0 text-amber-400" />
            ) : (
              <Sun className="h-5 w-5 shrink-0 text-emerald-400" />
            )}

            <span className="text-xs font-bold tracking-wide opacity-80">大盤氣候濾網</span>

            {marketClimate ? (
              <>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-bold ${
                    marketClimate.status === 'tailwind'
                      ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                      : marketClimate.status === 'choppy'
                        ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                        : 'border-rose-400/60 bg-rose-500/25 text-rose-100'
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      marketClimate.status === 'tailwind'
                        ? 'bg-emerald-400'
                        : marketClimate.status === 'choppy'
                          ? 'bg-amber-400'
                          : 'bg-rose-400 animate-pulse'
                    }`}
                  />
                  {marketClimate.label}
                </span>

                <span className="font-mono text-xs font-semibold opacity-90">
                  {marketClimate.symbolLabel}
                  {marketClimate.price !== null ? ` ${formatPrice(marketClimate.price)}` : ''}{' '}
                  <span
                    className={
                      marketClimate.changePct >= 0 ? 'text-rose-300' : 'text-emerald-300'
                    }
                  >
                    ({formatSignedPct(marketClimate.changePct)})
                  </span>
                </span>
              </>
            ) : (
              <span className="text-xs text-slate-400">
                等待抓取加權指數 (IX0001) / 0050 即時漲跌幅...
              </span>
            )}
          </div>

          {/* Demo 模式下提供大盤氣候與時間窗模擬切換，方便立即測試各種狀態 */}
          {demoMode && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-slate-400">時段：</span>
              <button
                type="button"
                onClick={() => setDemoPhase('radar_watch')}
                className={`rounded-lg border px-2 py-0.5 font-semibold ${
                  demoPhase === 'radar_watch'
                    ? 'border-amber-400 bg-amber-500/30 text-amber-100'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                }`}
              >
                09:05 觀察期
              </button>
              <button
                type="button"
                onClick={() => setDemoPhase('golden')}
                className={`rounded-lg border px-2 py-0.5 font-semibold ${
                  demoPhase === 'golden'
                    ? 'border-emerald-400 bg-emerald-500/30 text-emerald-100'
                    : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
                }`}
              >
                09:10 已解鎖
              </button>
              <span className="ml-1 text-slate-400">氣候：</span>
              <button
                type="button"
                onClick={() => setMarketClimate(classifyMarketClimate('IX0001', 23185.4, 0.42))}
                className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-200 hover:bg-emerald-500/25"
              >
                順風
              </button>
              <button
                type="button"
                onClick={() => setMarketClimate(classifyMarketClimate('IX0001', 22980.0, -0.52))}
                className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-200 hover:bg-amber-500/25"
              >
                偏弱
              </button>
              <button
                type="button"
                onClick={() => setMarketClimate(classifyMarketClimate('IX0001', 22790.5, -1.28))}
                className="rounded-lg border border-rose-500/50 bg-rose-500/20 px-2 py-0.5 font-semibold text-rose-200 hover:bg-rose-500/30"
              >
                逆風
              </button>
            </div>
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
            重新掃描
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

      {/* 1.8 雙週期 1 分 K 即時觸發提醒卡（90 秒防重複洗版，手機友善） */}
      {signalAlertEnabled && recentAlerts.length > 0 && (
        <section className="rounded-2xl border border-sky-500/40 bg-sky-950/25 px-4 py-3 shadow-md">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Zap className="h-4 w-4 shrink-0 text-amber-300" />
              <span className="text-xs font-bold text-sky-100">
                最新雙週期訊號提醒（90 秒防洗版）
              </span>
            </div>
            <button
              type="button"
              onClick={() => setRecentAlerts([])}
              className="rounded-lg px-2 py-0.5 text-[11px] font-medium text-slate-400 transition hover:bg-slate-800/80 hover:text-white"
            >
              清除
            </button>
          </div>
          <div className="mt-2 space-y-1.5">
            {recentAlerts.slice(0, 3).map((alert) => {
              const isWeak = alert.signalType === 'WEAKNESS_ALERT';
              return (
                <div
                  key={alert.id}
                  className={`flex flex-col gap-1 rounded-xl border px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between ${
                    isWeak
                      ? 'border-rose-500/50 bg-rose-950/45 text-rose-100'
                      : 'border-emerald-500/45 bg-emerald-950/35 text-emerald-100'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] opacity-75">
                      {alert.taipeiTimeText}
                    </span>
                    <span className="font-mono font-bold text-white">
                      {alert.code} {alert.name}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        isWeak
                          ? 'bg-rose-500/25 text-rose-200 border border-rose-400/40'
                          : 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40'
                      }`}
                    >
                      {alert.label}
                    </span>
                    <span className="font-medium">{alert.message}</span>
                  </div>
                  <span className="font-mono text-[11px] opacity-80">
                    現價 {formatPrice(alert.price)} / 均價 {formatPrice(alert.vwap)}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 2. 主視覺戰術卡（Hero Card） */}
      <section className="rounded-2xl border border-slate-800 bg-[#0d1321] p-5 shadow-xl">
        {/* 大盤重挫逆風警告（即使有標的達標也強力警示切勿硬做多） */}
        {isMarketHeadwind && (
          <div className="mb-4 flex items-start gap-3 rounded-xl border-2 border-rose-500/80 bg-rose-950/75 p-3.5 text-rose-100">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
            <div>
              <p className="text-sm font-black text-rose-200">
                ⛔ 逆風鎖定進場：{marketClimate.symbolLabel} 重挫{' '}
                {formatSignedPct(marketClimate.changePct)}（≤ -0.8%）
              </p>
              <p className="mt-0.5 text-xs text-rose-200/90">
                大盤處於明顯空方賣壓，即便個股符合劇本也極易遭大盤拖累假突破。進場卡已硬性鎖定（不顯示掛單價），今日空手觀望，切勿硬做多！
              </p>
            </div>
          </div>
        )}

        {scenarioCWatching.length > 0 && (
          <div className="mb-4 space-y-2">
            {scenarioCWatching.map((item) => (
              <div
                key={item.candidate.code}
                className={`rounded-xl border-2 p-3.5 ${
                  item.nearVwapWatch
                      ? 'border-amber-400/70 bg-amber-950/40 text-amber-100'
                      : 'border-violet-400/70 bg-violet-950/50 text-violet-100'
                }`}
              >
                <p
                  className={`text-sm font-black ${
                    item.nearVwapWatch
                        ? 'text-amber-200'
                        : 'text-violet-200'
                  }`}
                >
                  {item.badgeText}：{item.candidate.code} {item.candidate.name} 觸發價{' '}
                  {formatPrice(item.quote?.currentPrice ?? null)}
                </p>
                <p className="mt-1 text-xs leading-relaxed opacity-90">{item.reason}</p>
                <p className="mt-1 text-[11px] font-bold opacity-90">{winRateScoreText({ ...item, scenarioId: item.scenarioId })}</p>
                <p className="mt-1 text-[11px] opacity-70">
                  {item.nearVwapWatch
                      ? '均價附近觀察・未站穩均價，站回均價才算轉強；不參與勝出鎖定。'
                      : '觀察模式・累積樣本驗證中，不參與勝出鎖定；訊號開盤即時顯示，不等 09:10 解鎖。'}
                </p>
              </div>
            ))}
          </div>
        )}

        {scenarioDWatching.length > 0 && (
          <div className="mb-4 space-y-2">
            {scenarioDWatching.map((item) => (
              <div
                key={item.candidate.code}
                className="rounded-xl border-2 border-green-400/70 bg-green-950/50 p-3.5 text-green-100"
              >
                <p className="text-sm font-black text-green-200">
                  {item.badgeText}：{item.candidate.code} {item.candidate.name} 觸發價{' '}
                  {formatPrice(item.quote?.currentPrice ?? null)}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-green-100/90">{item.reason}</p>
                <p className="mt-1 text-[11px] font-bold text-green-100/90">{winRateScoreText({ ...item, scenarioId: item.scenarioId })}</p>
                <p className="mt-1 text-[11px] text-green-200/70">
                  觀察模式・累積樣本驗證中，不參與勝出鎖定；訊號開盤即時顯示，不等 09:10
                  解鎖。放空須確認券源、當天必須買回不能留倉。
                  {item.dbestCandidate
                    ? '⭐ D最佳候選只標記驗證（另記 2.5%/1.0%/60分鐘口徑），未實盤驗證不當進場指令。'
                    : ''}
                </p>
              </div>
            ))}
          </div>
        )}

        {rescanBreakout && (
          <div className="mb-4 rounded-xl border-2 border-violet-400/70 bg-violet-950/50 p-3.5 text-violet-100">
            <p className="text-sm font-black text-violet-200">
              👀 劇本 R 觀察記錄｜二次掃描突破・勝率驗證中・不當正式候選{isMarketHeadwind ? '（逆風）' : ''}：{rescanBreakout.candidate.code}{' '}
              {rescanBreakout.candidate.name} 現價 {formatPrice(rescanBreakout.quote.currentPrice)}
              （乖離 +{rescanBreakout.biasPct.toFixed(2)}%・量比 {rescanBreakout.estVolRatio.toFixed(2)}x）
            </p>
            <p className="mt-1 text-xs leading-relaxed opacity-90">
              09:30 後突破均價 {formatPrice(rescanBreakout.quote.vwap)} 且爆量。觀察區間回測均價附近{' '}
              {formatPrice(rescanBreakout.entryRange.low)} ~ {formatPrice(rescanBreakout.entryRange.high)}，
              停利 {formatPrice(rescanBreakout.takeProfit)}（+1.5%），停損 {formatPrice(rescanBreakout.stopLoss)}；
              跌破均價失效，20 分鐘沒續攻就走。R 已降級只記錄驗證（半年回測 480 筆勝率 25.8%、期望值 -0.50%/筆），不當正式候選推薦。
            </p>
            <p className="mt-1 text-[11px] font-bold opacity-90">
              {winRateScoreText({ candidate: rescanBreakout.candidate, quote: rescanBreakout.quote, biasPct: rescanBreakout.biasPct, estVolRatio: rescanBreakout.estVolRatio, earlyVolRatioPct: rescanBreakout.earlyVolRatioPct, scenarioId: 'R' })}
            </p>
            <p className="mt-1 text-[11px] opacity-70">
              降級觀察記錄・累積樣本驗證中，不參與勝出鎖定、不自動下單、不推即時提醒{isMarketHeadwind ? '；大盤逆風，僅觀察不進場' : ''}。
            </p>
          </div>
        )}

        {displayClock.phase === 'turbulence' ? (
          /* 09:00 ~ 09:04 早盤亂流過濾期：隱藏進場卡 */
          <div className="flex flex-col items-center justify-center rounded-xl border border-amber-500/40 bg-amber-950/20 px-4 py-10 text-center">
            <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/40 bg-amber-500/15 text-amber-300">
              <Clock className="h-8 w-8" />
            </div>
            <h3 className="text-lg font-bold text-amber-200 sm:text-xl">
              早盤亂流過濾中（09:00–09:04）
            </h3>
            <p className="mt-2 max-w-md text-xs leading-relaxed text-amber-100/80">
              開盤前 5 分鐘隔日沖與市場單亂流劇烈，系統暫不顯示進場卡。將於{' '}
              <span className="font-mono font-bold text-amber-300">09:05</span> 雷達點名鎖定標的，並於{' '}
              <span className="font-mono font-bold text-emerald-300">09:10</span> 正式解鎖進場。
            </p>
            {displayClock.countdownText && (
              <div className="mt-3 rounded-xl border border-amber-400/40 bg-slate-950/60 px-4 py-1.5 font-mono text-sm font-black text-amber-300">
                距離 09:05 雷達點名倒數 {displayClock.countdownText}
              </div>
            )}
          </div>
        ) : loadingScan && candidates.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-14 text-slate-400">
            <Loader2 className="mb-3 h-7 w-7 animate-spin text-sky-400" />
            <p className="text-sm font-medium">
              正在並行掃描上市／上櫃最新行情並篩選盤前候選池標的...
            </p>
          </div>
        ) : winner && winner.riskCalc && winner.quote ? (
          <div className="space-y-5">
            {/* >= 10:15 嚴格過時鎖定橫幅（非模擬模式下強制禁止綠燈解鎖） */}
            {isSessionLocked && (
              <div className="flex items-start gap-3 rounded-xl border-2 border-rose-500/55 bg-slate-900/90 p-3.5 text-slate-200 shadow-md">
                <Lock className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
                <div>
                  <p className="text-sm font-black text-rose-300">
                    🔒 已過 10:15 黃金時段・今日收工
                  </p>
                  <p className="mt-0.5 text-xs text-slate-300">
                    台北時間已超過 10:15（目前 {displayClock.taipeiTimeText}），系統已強制鎖定開新倉訊號並暫停 10 秒輪詢，以下數據僅供盤後覆盤檢視。
                  </p>
                </div>
              </div>
            )}

            {/* 09:05 ~ 09:09 雷達鎖定觀察期：醒目黃色橫幅 */}
            {!isSessionLocked && displayClock.phase === 'radar_watch' && (
              <div className="flex items-start gap-3 rounded-xl border-2 border-amber-400/80 bg-amber-950/60 p-3.5 text-amber-100 shadow-md">
                <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-black text-amber-200">
                      ⏳ 隔日沖消化期・09:10 解鎖進場，先記均價與高點，手綁起來切勿市價追單
                    </p>
                    {displayClock.countdownText && (
                      <span className="rounded-lg bg-amber-400/20 px-2 py-0.5 font-mono text-xs font-bold text-amber-200 border border-amber-400/40">
                        解鎖倒數 {displayClock.countdownText}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-amber-100/85">
                    關鍵觀察價位：日內均價 VWAP{' '}
                    <span className="font-mono font-bold text-amber-300">
                      {formatPrice(winner.quote.vwap)}
                    </span>{' '}
                    ｜ 早盤高點{' '}
                    <span className="font-mono font-bold text-white">
                      {formatPrice(winner.quote.high)}
                    </span>
                  </p>
                </div>
              </div>
            )}

            {/* 頂部標的與總分 */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  {/* >= 10:15 強制鎖定；乖離 > +0.8% 或 09:05 觀察期禁止亮綠燈 */}
                  {isMarketHeadwind ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/25 px-2.5 py-0.5 text-xs font-bold text-rose-200 border border-rose-400/60">
                      <Lock className="h-3.5 w-3.5" />
                      大盤逆風・進場已鎖定
                    </span>
                  ) : isSessionLocked ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-bold text-rose-300 border border-rose-500/50">
                      <Lock className="h-3.5 w-3.5" />
                      已過 10:15 黃金時段・今日收工
                    </span>
                  ) : displayClock.phase === 'radar_watch' ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-xs font-bold text-amber-200 border border-amber-400/50">
                      <Crosshair className="h-3.5 w-3.5" />
                      09:05 雷達點名・等待 09:10 解鎖
                    </span>
                  ) : winner.biasRadar?.level === 'chasing_warning' ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/25 px-2.5 py-0.5 text-xs font-bold text-amber-200 border border-amber-400/60">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-300" />
                      黃燈警戒・已拉高勿追
                    </span>
                  ) : winner.biasRadar?.level === 'slight_high' ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-2.5 py-0.5 text-xs font-bold text-sky-200 border border-sky-400/50">
                      <Crosshair className="h-3.5 w-3.5" />
                      09:10 唯一鎖定・略高掛限價
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-xs font-bold text-emerald-300 border border-emerald-500/40">
                      <Crosshair className="h-3.5 w-3.5" />
                      09:10 絕佳狙擊點・綠燈解鎖
                    </span>
                  )}
                  <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-300">
                    {winner.candidate.marketLabel} {winner.candidate.market}
                  </span>
                  <span className="rounded-md bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-300 border border-sky-500/30">
                    盤前第 #{winner.candidate.rank} 名
                  </span>
                  {winner.estVolRatio !== null && (
                    <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300 border border-emerald-500/30">
                      預估量比 {winner.estVolRatio.toFixed(2)}x
                    </span>
                  )}
                  {winner.intradayAmpPct !== null && (
                    <span className="rounded-md bg-sky-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-300 border border-sky-500/30">
                      振幅 {winner.intradayAmpPct.toFixed(2)}%
                    </span>
                  )}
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
              <div
                className={`flex shrink-0 items-center gap-3 rounded-2xl border px-4 py-3 ${
                  isSessionLocked
                    ? 'border-slate-700 bg-slate-900/70'
                    : winner.biasRadar?.level === 'chasing_warning' ||
                        displayClock.phase === 'radar_watch'
                      ? 'border-amber-400/45 bg-amber-950/25'
                      : 'border-emerald-500/30 bg-emerald-950/25'
                }`}
              >
                <div>
                  <div
                    className={`text-[11px] font-medium ${
                      isSessionLocked
                        ? 'text-slate-400'
                        : winner.biasRadar?.level === 'chasing_warning' ||
                            displayClock.phase === 'radar_watch'
                          ? 'text-amber-300/85'
                          : 'text-emerald-300/80'
                    }`}
                  >
                    決策總分
                  </div>
                  <div
                    className={`font-mono text-2xl font-black ${
                      isSessionLocked
                        ? 'text-slate-300'
                        : winner.biasRadar?.level === 'chasing_warning' ||
                            displayClock.phase === 'radar_watch'
                          ? 'text-amber-300'
                          : 'text-emerald-300'
                    }`}
                  >
                    {winner.totalScore}
                  </div>
                </div>
                <div className="border-l border-white/15 pl-3 text-[11px] text-slate-300">
                  <div>盤前分數：{winner.candidate.preScore}</div>
                  <div className={isSessionLocked ? 'text-slate-400' : 'text-emerald-300'}>
                    劇本加分：+{winner.bonusScore}
                  </div>
                </div>
              </div>
            </div>

            {/* 雙週期（5分K方向＋1分K扣板機）訊號狀態列 */}
            {winnerDualSignal && (
              <div
                className={`flex flex-col gap-2 rounded-xl border px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between ${
                  winnerDualSignal.oneMinSignal === 'WEAKNESS_ALERT'
                    ? 'border-rose-500/60 bg-rose-950/40'
                    : winnerDualSignal.oneMinSignal === 'PULLBACK_REBOUND' ||
                        winnerDualSignal.oneMinSignal === 'BREAKOUT_VOLUME'
                      ? 'border-emerald-400/60 bg-emerald-950/35'
                      : winnerDualSignal.fiveMinDirection === 'bullish'
                        ? 'border-sky-500/35 bg-sky-950/20'
                        : 'border-slate-700/80 bg-slate-900/60'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-300">
                    <Zap className="h-3.5 w-3.5 text-amber-300" />
                    雙週期訊號
                  </span>

                  {/* 5分K方向徽章 */}
                  <span
                    className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                      winnerDualSignal.fiveMinDirection === 'bullish'
                        ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                        : winnerDualSignal.fiveMinDirection === 'overheated'
                          ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                          : winnerDualSignal.fiveMinDirection === 'weak'
                            ? 'border-rose-400/60 bg-rose-500/25 text-rose-200'
                            : 'border-slate-600/70 bg-slate-800/80 text-slate-300'
                    }`}
                  >
                    {winnerDualSignal.fiveMinLabel}
                  </span>

                  {/* 最新1分K訊號徽章 */}
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                      winnerDualSignal.oneMinSignal === 'WEAKNESS_ALERT'
                        ? 'border-rose-400/70 bg-rose-500/30 text-rose-100'
                        : winnerDualSignal.oneMinSignal === 'PULLBACK_REBOUND' ||
                            winnerDualSignal.oneMinSignal === 'BREAKOUT_VOLUME'
                          ? 'border-emerald-400/70 bg-emerald-500/30 text-emerald-100'
                          : 'border-slate-600/70 bg-slate-800/70 text-slate-300'
                    }`}
                  >
                    {winnerDualSignal.oneMinSignal && (
                      <span
                        className={`h-1.5 w-1.5 rounded-full animate-pulse ${
                          winnerDualSignal.oneMinSignal === 'WEAKNESS_ALERT'
                            ? 'bg-rose-300'
                            : 'bg-emerald-300'
                        }`}
                      />
                    )}
                    {winnerDualSignal.oneMinLabel}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {winnerDualSignal.oneMinMessage ? (
                    <span
                      className={`font-semibold ${
                        winnerDualSignal.oneMinSignal === 'WEAKNESS_ALERT'
                          ? 'text-rose-200'
                          : 'text-emerald-200'
                      }`}
                    >
                      {winnerDualSignal.oneMinMessage}
                    </span>
                  ) : (
                    <span className="text-[11px] text-slate-400">
                      09:10–10:15 自動比對 10 秒快照（純本機運算）
                    </span>
                  )}
                  <span className="rounded bg-slate-950/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                    快照 {winnerDualSignal.snapshotCount}/{MAX_SNAPSHOTS_PER_STOCK}
                  </span>
                </div>
              </div>
            )}

            {/* 核心價位四格卡 */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {/* 建議進場區間 + 防追高乖離雷達 */}
              <div
                className={`rounded-xl border p-3.5 ${
                  isMarketHeadwind
                    ? 'border-rose-500/70 bg-rose-950/50'
                    : isSessionLocked
                      ? 'border-slate-700 bg-slate-900/70 opacity-85'
                    : winner.biasRadar?.level === 'chasing_warning'
                      ? 'border-amber-400/70 bg-amber-950/45 shadow-md shadow-amber-950/40'
                        : winner.biasRadar?.level === 'slight_high'
                          ? 'border-sky-400/50 bg-sky-950/30'
                          : 'border-emerald-400/55 bg-emerald-950/30'
                }`}
              >
                <div className="flex items-center justify-between gap-1 text-xs font-bold">
                  <span
                    className={
                      isMarketHeadwind
                        ? 'text-rose-300'
                        : isSessionLocked
                          ? 'text-slate-400'
                        : winner.biasRadar?.level === 'chasing_warning'
                          ? 'text-amber-300'
                          : winner.biasRadar?.level === 'slight_high'
                            ? 'text-sky-300'
                            : 'text-emerald-300'
                    }
                  >
                    {isMarketHeadwind
                      ? '🔒 逆風鎖定・禁止進場'
                      : isSessionLocked
                        ? '🔒 進場訊號已鎖定'
                        : winner.biasRadar?.level === 'chasing_warning'
                        ? '⚠ 建議掛單價（錨定均價）'
                        : '建議進場區間'}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                      isMarketHeadwind || isSessionLocked
                        ? 'bg-rose-500/20 text-rose-300'
                        : winner.biasRadar?.level === 'chasing_warning'
                          ? 'bg-amber-400/25 text-amber-200'
                          : winner.biasRadar?.level === 'slight_high'
                            ? 'bg-sky-400/20 text-sky-200'
                            : 'bg-emerald-400/20 text-emerald-200'
                    }`}
                  >
                    {isMarketHeadwind
                      ? '🔒 逆風鎖定'
                      : isSessionLocked
                        ? '🔒 已收工'
                      : winner.biasRadar?.level === 'chasing_warning'
                        ? '🟡 黃燈'
                        : winner.biasRadar?.level === 'slight_high'
                          ? '🔵 淺綠/藍'
                          : '🟢 綠燈'}
                  </span>
                </div>
                <div className="mt-1.5 font-mono text-xl font-black text-white">
                  {isMarketHeadwind
                    ? '—'
                    : winner.entryRange
                      ? `${formatPrice(winner.entryRange.low)} ~ ${formatPrice(winner.entryRange.high)}`
                      : formatPrice(winner.riskCalc.entryPrice)}
                </div>
                <div
                  className={`mt-1 text-[11px] font-semibold leading-snug ${
                    isMarketHeadwind
                      ? 'text-rose-200'
                      : isSessionLocked
                        ? 'text-slate-400'
                        : winner.biasRadar?.level === 'chasing_warning'
                          ? 'text-amber-200'
                        : winner.biasRadar?.level === 'slight_high'
                          ? 'text-sky-200/90'
                          : 'text-emerald-200/90'
                  }`}
                >
                  {isMarketHeadwind
                    ? '大盤逆風（≤ -0.8%），回測顯示逆風做多勝率明顯較差，今日不進場'
                    : isSessionLocked
                      ? '已過 10:15 黃金時段，僅供覆盤參考'
                    : (winner.biasRadar?.label ??
                      `均價乖離 ${winner.biasPct !== null ? `+${winner.biasPct.toFixed(2)}%` : '—'}`)}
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
                  停損距 {winner.stopLossDistPct?.toFixed(2) ?? winner.riskCalc.stopLossDistPct.toFixed(2)}%（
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
                <div className="text-[10px] text-slate-400">預估量比 / 振幅</div>
                <div className="font-mono text-xs font-bold text-emerald-300">
                  {winner.estVolRatio !== null ? `${winner.estVolRatio.toFixed(2)}x` : '—'} /{' '}
                  {winner.intradayAmpPct !== null ? `${winner.intradayAmpPct.toFixed(2)}%` : '—'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">今量 / 昨量</div>
                <div className="font-mono text-xs font-bold text-slate-200">
                  {formatLots(winner.quote.volumeLots)} / {formatLots(winner.candidate.prevVolumeLots)} 張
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
                ? '尚未取得盤前候選池。請點擊上方「重掃候選池」或開啟「模擬 09:05 測試」檢視流程。'
                : !decision.hasQuotes
                  ? '已取得盤前候選池名單，等待開盤後富果即時報價回傳即可自動判定。'
                  : '熱門 Top 5 標的目前皆未同時通過劇本 A 與實戰風控濾網（量比／停損距離／單筆風險／振幅），劇本 B/C/D 為觀察模式不參與鎖定（劇本 C/D 訊號會即時顯示在上方橫幅），空手也是一種頂級紀律。'}
            </p>
          </div>
        )}
      </section>

      {/* 3. 熱門 Top 5 淘汰明細（候選池 20 遞補）（可折疊） */}
      <section className="overflow-hidden rounded-2xl border border-slate-800 bg-[#0d1321] shadow-lg">
        <button
          type="button"
          onClick={() => setShowTop5Details((prev) => !prev)}
          className="flex w-full items-center justify-between px-4 py-3.5 text-left transition hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-2.5">
            <span className="text-sm font-bold text-white">熱門 Top 5 淘汰明細（候選池 20 遞補）</span>
            <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-300">
              {decision.evaluated.length} 檔
            </span>
          </div>
          {showTop5Details ? (
            <ChevronUp className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          )}
        </button>

        {decision.hotPoolRefillActive && (
          <div className="border-t border-slate-800/80 px-4 py-2.5 text-[11px] leading-relaxed text-slate-300">
            <span className="font-bold text-sky-300">熱門遞補明細：</span>
            {decision.hotPoolPromoted.length > 0
              ? `遞補進 ${decision.hotPoolPromoted
                  .map((c) => `${c.code} ${c.name}（盤前第 ${c.rank} 名）`)
                  .join('、')}；`
              : '無遞補進；'}
            {decision.hotPoolDisplaced.length > 0
              ? `被擠掉盤前前 5：${decision.hotPoolDisplaced
                  .map((c) => `${c.code} ${c.name}（盤前第 ${c.rank} 名，${c.reason}）`)
                  .join('、')}`
              : '盤前前 5 全數留任'}
          </div>
        )}

        {showTop5Details && (
          <div className="divide-y divide-slate-800/80 border-t border-slate-800/80">
            {decision.evaluated.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-400">
                目前無盤前候選池資料
              </div>
            ) : (
              decision.evaluated.map((item) => {
                const { candidate, quote } = item;
                const badgeClass =
                  item.status === 'winner'
                    ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                    : item.status === 'runner_up'
                      ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                      : item.status === 'watching'
                        ? item.scenarioId === 'D'
                          ? 'border-green-500/40 bg-green-500/15 text-green-300'
                          : 'border-violet-500/40 bg-violet-500/15 text-violet-300'
                      : item.status === 'waiting_quote'
                        ? 'border-slate-700 bg-slate-800/70 text-slate-300'
                        : 'border-rose-500/40 bg-rose-500/15 text-rose-300';

                const volPass =
                  item.estVolRatio !== null &&
                  item.estVolRatio >= MIN_EST_VOL_RATIO &&
                  (quote?.volumeLots === null ||
                    quote?.volumeLots === undefined ||
                    quote.volumeLots >= MIN_INTRADAY_VOLUME_LOTS);
                const ampPass = item.intradayAmpPct !== null && item.intradayAmpPct >= 1.8;
                const rowDualSig = dualSignalsMap[normalizeStockCode(candidate.code)];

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
                          {candidate.marketLabel}
                        </span>
                        <span className="rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                          盤前 {candidate.preScore}分
                          {item.bonusScore > 0 ? ` (+${item.bonusScore})` : ''}
                        </span>
                        <span className="rounded bg-slate-800/60 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                          昨值 {candidate.amountBillion.toFixed(1)}億
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                            item.estVolRatio === null
                              ? 'bg-slate-800/60 text-slate-400'
                              : volPass
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          預估量比{' '}
                          {item.estVolRatio !== null ? `${item.estVolRatio.toFixed(2)}x` : '—'}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                            item.intradayAmpPct === null
                              ? 'bg-slate-800/60 text-slate-400'
                              : ampPass
                                ? 'bg-sky-500/15 text-sky-300'
                                : 'bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          振幅{' '}
                          {item.intradayAmpPct !== null
                            ? `${item.intradayAmpPct.toFixed(2)}%`
                            : '—'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {rowDualSig &&
                          (rowDualSig.oneMinSignal ||
                            (item.status !== 'eliminated' && item.status !== 'watching' && inGoldenWindow)) && (
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                                rowDualSig.oneMinSignal === 'WEAKNESS_ALERT'
                                  ? 'border-rose-400/60 bg-rose-500/20 text-rose-200'
                                  : rowDualSig.oneMinSignal === 'PULLBACK_REBOUND' ||
                                      rowDualSig.oneMinSignal === 'BREAKOUT_VOLUME'
                                    ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                                    : rowDualSig.fiveMinDirection === 'bullish'
                                      ? 'border-sky-400/40 bg-sky-500/15 text-sky-200'
                                      : 'border-slate-700 bg-slate-800/80 text-slate-300'
                              }`}
                            >
                              {rowDualSig.oneMinSignal
                                ? rowDualSig.oneMinLabel
                                : `${rowDualSig.fiveMinLabel}・${rowDualSig.oneMinLabel}`}
                            </span>
                          )}
                        <span
                          className={`inline-flex w-fit items-center rounded-full border px-2.5 py-0.5 text-xs font-bold ${badgeClass}`}
                        >
                          {item.badgeText}
                        </span>
                      </div>
                    </div>

                    <p className="mt-1.5 text-xs text-slate-300">{item.reason}</p>
                    {item.status === 'watching' && item.riskCalc && item.entryRange && (
                      <p
                        className={`mt-1 font-mono text-[11px] font-semibold ${
                          item.scenarioId === 'D' ? 'text-green-300' : 'text-violet-300'
                        }`}
                      >
                        {item.scenarioId === 'D' ? (
                          <>
                            放空區間 {formatPrice(item.entryRange.low)} ~{' '}
                            {formatPrice(item.entryRange.high)}（低於{' '}
                            {formatPrice(item.entryRange.low * 0.997)} 不追殺）｜回補停利{' '}
                            {formatPrice(item.riskCalc.takeProfit)}（扣成本淨利約 +NT${' '}
                            {item.riskCalc.estNetProfitNtd.toLocaleString('zh-TW')}/張）｜停損{' '}
                            {formatPrice(item.riskCalc.stopLoss)}（最大虧損約 -NT${' '}
                            {item.riskCalc.maxLossNtd.toLocaleString('zh-TW')}/張）
                          </>
                        ) : (
                          <>
                            進場區間 {formatPrice(item.entryRange.low)} ~{' '}
                            {formatPrice(item.entryRange.high)}（不追價上限{' '}
                            {formatPrice(item.entryRange.high)}）｜停利{' '}
                            {formatPrice(item.riskCalc.takeProfit)}（扣成本淨利約 +NT${' '}
                            {item.riskCalc.estNetProfitNtd.toLocaleString('zh-TW')}/張）｜停損{' '}
                            {formatPrice(item.riskCalc.stopLoss)}
                          </>
                        )}
                      </p>
                    )}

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
                        <span className="text-slate-500">今/昨量 </span>
                        <span className="font-mono font-semibold text-slate-300">
                          {quote?.volumeLots != null ? formatLots(quote.volumeLots) : '—'}/
                          {formatLots(candidate.prevVolumeLots)}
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

      {/* 3.5 鎖定歷史紀錄（本機保存，供日後驗證勝率） */}
      <section className="overflow-hidden rounded-2xl border border-slate-800 bg-[#0d1321] shadow-lg">
        <button
          type="button"
          onClick={() => setShowHistory((prev) => !prev)}
          className="flex w-full items-center justify-between px-4 py-3.5 text-left transition hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-2.5">
            <span className="text-sm font-bold text-white">鎖定歷史紀錄</span>
            <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-300">
              {historyRecords.length} 筆
            </span>
            <span className="hidden text-[11px] text-slate-500 sm:inline">
              只存 App 訊號並上傳雲端驗證勝率，不記錄實際交易
            </span>
          </div>
          {showHistory ? (
            <ChevronUp className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          )}
        </button>

        {showHistory && (
          <div className="border-t border-slate-800/80 px-4 py-3">
            {historyRecords.length === 0 ? (
              <p className="py-2 text-center text-xs text-slate-400">
                尚無紀錄。交易日 09:05 後鎖定到標的時會自動存下來，累積後可驗證勝率。
              </p>
            ) : (
              <>
                <div className="divide-y divide-slate-800/80">
                  {historyRecords.slice(0, 30).map((rec) => (
                    <div
                      key={`${rec.dateKey}-${rec.code}-${rec.scenarioId ?? 'none'}-${rec.recordedAt}`}
                      className="flex flex-col gap-1 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-slate-400">{rec.dateKey}</span>
                        <span className="font-mono font-bold text-white">
                          {rec.code} {rec.name}
                        </span>
                        <span className="rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] text-sky-300">
                          {rec.scenarioId === 'R' ? '二次掃描觀察' : rec.scenarioId === 'N' ? '對照組' : rec.scenarioId === 'V' ? 'V轉觀察' : `劇本 ${rec.scenarioId ?? '—'}`}・總分 {rec.totalScore}{rec.winRateScore != null ? `・勝率評分 ${rec.winRateScore}（${winRateGradeLabel(rec.winRateGrade)}・觀察等級，樣本累積中）` : ''}
                        </span>
                        {rec.dbestCandidate && (
                          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                            ⭐ D最佳候選觀察（2.5%/1.0%/60分另記）
                          </span>
                        )}
                        {(rec.excludeFromStats ??
                          Boolean(rec.isEtf || (rec.stopLossDistPct ?? 0) > 1.2)) && (
                          <span className="rounded bg-slate-700/80 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                            不計入正式統計
                            {rec.excludeReason
                              ? `（${rec.excludeReason}）`
                              : rec.isEtf
                                ? '（ETF）'
                                : '（停損距>1.2%）'}
                          </span>
                        )}
                        {rec.marketLabel && (
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              rec.marketStatus === 'headwind'
                                ? 'bg-rose-500/15 text-rose-300'
                                : rec.marketStatus === 'choppy'
                                  ? 'bg-amber-500/15 text-amber-300'
                                  : 'bg-emerald-500/15 text-emerald-300'
                            }`}
                          >
                            {rec.marketLabel}
                            {rec.marketChangePct !== null
                              ? ` (${formatSignedPct(rec.marketChangePct)})`
                              : ''}
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-slate-300">
                        掛單{' '}
                        {rec.entryLow !== null && rec.entryHigh !== null
                          ? `${formatPrice(rec.entryLow)} ~ ${formatPrice(rec.entryHigh)}`
                          : '—'}{' '}
                        ｜ 停損 {formatPrice(rec.stopLoss)} ｜ 停利 {formatPrice(rec.takeProfit)}
                        {rec.scenarioId && (
                          <span
                            className={
                              rec.pathOutcome === 'take_profit'
                                ? ' text-rose-300'
                                : rec.pathOutcome === 'stop_loss'
                                  ? ' text-emerald-300'
                                  : ' text-slate-400'
                            }
                          >
                            {' ｜ 路徑 '}
                            {rec.pathOutcome === 'take_profit'
                              ? `先到停利（${rec.pathOutcomeMinutes ?? '—'} 分鐘${rec.pathOutcomeAt ? ` ${rec.pathOutcomeAt}` : ''}）`
                              : rec.pathOutcome === 'stop_loss'
                                ? `先到停損（${rec.pathOutcomeMinutes ?? '—'} 分鐘${rec.pathOutcomeAt ? ` ${rec.pathOutcomeAt}` : ''}）`
                                : rec.pathOutcome === 'time_stop'
                                  ? '時間停損（20 分鐘未碰停利/停損）'
                                  : rec.triggeredAtMs
                                    ? '追蹤中/不完整（App 未持續開啟則留空）'
                                    : '未記錄（舊紀錄）'}
                            {rec.pathHigh20m != null && rec.pathLow20m != null
                              ? `・20分鐘高 ${formatPrice(rec.pathHigh20m)} / 低 ${formatPrice(rec.pathLow20m)}`
                              : ''}
                            {rec.pathNetPnlPct != null
                              ? `・扣成本 ${formatSignedPct(rec.pathNetPnlPct)}`
                              : ''}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex justify-end border-t border-slate-800/80 pt-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      clearSniperHistory();
                      setHistoryRecords([]);
                    }}
                    className="rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-400 transition hover:border-rose-500/50 hover:text-rose-300"
                  >
                    清除歷史紀錄
                  </button>
                </div>
              </>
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

      {/* 設定抽屜（當沖風控參數 + 手續費折數） */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-sm">
          <div className="flex h-full w-full max-w-md flex-col border-l border-slate-800 bg-[#0b1120] p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3.5">
              <div className="flex items-center gap-2">
                <Settings2 className="h-5 w-5 text-sky-400" />
                <h3 className="text-base font-bold text-white">當沖風控參數設定</h3>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5 flex-1 space-y-4 overflow-y-auto pr-1">
              {/* 4 項當沖實戰風控參數 */}
              <div className="space-y-3.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-sky-300">實戰風控門檻（自動存於本機）</span>
                  <button
                    type="button"
                    onClick={handleResetDraftSettings}
                    className="text-[11px] font-medium text-slate-400 hover:text-sky-300"
                  >
                    恢復預設值
                  </button>
                </div>

                {/* 1. 單張股價上限 */}
                <div>
                  <label className="text-xs font-semibold text-slate-200">
                    單張股價上限（元，輸入 0 代表不限）
                  </label>
                  <input
                    type="number"
                    step="10"
                    min="0"
                    value={draftMaxPrice}
                    onChange={(e) => setDraftMaxPrice(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white focus:border-sky-500 focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-slate-400">
                    預設 200 元；修改儲存後會自動重抓 <code className="text-sky-300">{PREMARKET_SCAN_ENDPOINT}?maxPrice=...</code>
                  </p>
                </div>

                {/* 2. 單筆最大可承受虧損 */}
                <div>
                  <label className="text-xs font-semibold text-slate-200">
                    單筆最大可承受虧損（元，含稅費）
                  </label>
                  <input
                    type="number"
                    step="500"
                    min="500"
                    value={draftMaxLoss}
                    onChange={(e) => setDraftMaxLoss(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white focus:border-sky-500 focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-slate-400">
                    預設 3,000 元；操作 1 張觸及停損的預估虧損超標將直接淘汰。
                  </p>
                </div>

                {/* 3. 最大停損距離上限 */}
                <div>
                  <label className="text-xs font-semibold text-slate-200">
                    最大停損距離上限（%）
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0.5"
                    max="10"
                    value={draftMaxStopDist}
                    onChange={(e) => setDraftMaxStopDist(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white focus:border-sky-500 focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-slate-400">
                    預設 2.0%；若 (現價 - 停損) / 現價 超過此門檻則視為錯過起漲點淘汰。
                  </p>
                </div>

                {/* 4. 最小停損距離下限 */}
                <div>
                  <label className="text-xs font-semibold text-slate-200">
                    最小停損距離下限（%）
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="5"
                    value={draftMinStopDist}
                    onChange={(e) => setDraftMinStopDist(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white focus:border-sky-500 focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-slate-400">
                    預設 0.5%（回測改進）；停損距低於此門檻代表停利空間太小、容易被成本吃掉，直接淘汰。輸入 0 代表不設下限。
                  </p>
                </div>

                {/* 5. 劇本 B 參與開關 */}
                <div className="flex items-start justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2.5">
                  <div>
                    <p className="text-xs font-semibold text-slate-200">劇本 B 參與勝出鎖定</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
                      預設關閉：劇本 B 只顯示觀察、不參與鎖定（回測勝率僅 10%）。開啟後恢復原本參與方式。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDraftScenarioBEnabled((prev) => !prev)}
                    className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition ${
                      draftScenarioBEnabled
                        ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                        : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {draftScenarioBEnabled ? '參與中' : '觀察中'}
                  </button>
                </div>

                {/* 6. 09:05 早盤爆量門檻 */}
                <div>
                  <label className="text-xs font-semibold text-slate-200">
                    09:05 早盤爆量門檻（佔昨量 %）
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="100"
                    value={draftMinEarlyVol}
                    onChange={(e) => setDraftMinEarlyVol(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white focus:border-sky-500 focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-slate-400">
                    預設 8.0%；早盤張數 / 昨日總張數低於門檻時淘汰，避免無量假突破。
                  </p>
                </div>
              </div>

              {/* 手續費折數 */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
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
                  計算基準：買賣手續費 0.1425% × 折數 ＋ 當沖證交稅減半 0.15%。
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
