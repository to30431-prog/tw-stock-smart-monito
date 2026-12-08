import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Loader2, X } from 'lucide-react';
import { fetchKlineData } from '../api/klineApi';
import type { MarketType, UpsertStockPayload, WatchlistItem } from '../types';
import { analyzeEntrySuggestions, type EntryAdvisorResult } from '../utils/entryAdvisor';
import {
  analyzeTechnical,
  type IntradayQuoteInput,
  type TechnicalAnalysisResult,
} from '../utils/technicalAnalyzer';
import { normalizeStockCode, roundTwStockPrice } from '../utils/stockHelpers';
import { EntryAdvisorPanel } from './EntryAdvisorPanel';

export interface StockModalPrefill {
  market: MarketType;
  code: string;
  name?: string;
  currentPrice?: number | null;
  entryPrice?: number | null;
  stopLossPrice?: number | null;
  note?: string;
}

interface StockModalProps {
  isOpen: boolean;
  editingStock: WatchlistItem | null;
  prefillStock?: StockModalPrefill | null;
  autoQueryAdvisor?: boolean;
  onClose: () => void;
  onSubmit: (payload: UpsertStockPayload) => Promise<void>;
}

const DEFAULT_TP_MULTIPLIER = 1.12; // +12% 波段滿足點
const DEFAULT_SL_MULTIPLIER = 0.95; // -5% 嚴格停損線

export function StockModal({
  isOpen,
  editingStock,
  prefillStock,
  autoQueryAdvisor = false,
  onClose,
  onSubmit,
}: StockModalProps) {
  const [market, setMarket] = useState<MarketType>('TSE');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [entryPrice, setEntryPrice] = useState('');
  const [takeProfitPrice, setTakeProfitPrice] = useState('');
  const [stopLossPrice, setStopLossPrice] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 智能建議入場價狀態
  const [advisorVisible, setAdvisorVisible] = useState(false);
  const [advisorLoading, setAdvisorLoading] = useState(false);
  const [advisorError, setAdvisorError] = useState<string | null>(null);
  const [advisorResult, setAdvisorResult] = useState<EntryAdvisorResult | null>(null);
  const [technicalResult, setTechnicalResult] = useState<TechnicalAnalysisResult | null>(null);
  const [fallbackPrice, setFallbackPrice] = useState<number | null>(null);

  // 追蹤停利／停損是否仍可隨進場價輸入自動更新（使用者手動修改後即不覆蓋）
  const autoSyncTpRef = useRef(true);
  const autoSyncSlRef = useRef(true);

  const runEntryAdvisor = useCallback(
    async (
      targetCode: string,
      targetMarket: MarketType,
      knownPrice?: number | null,
      intradayInput?: IntradayQuoteInput
    ) => {
      const padded = normalizeStockCode(targetCode);
      if (!padded) {
        setError('請先輸入股票代號（例如 0050、2330），再查詢建議入場價。');
        return;
      }

      setError(null);
      setCode(padded);
      setAdvisorVisible(true);
      setAdvisorLoading(true);
      setAdvisorError(null);
      setAdvisorResult(null);
      setTechnicalResult(null);
      if (knownPrice && knownPrice > 0) {
        setFallbackPrice(knownPrice);
      }

      try {
        const res = await fetchKlineData(padded, targetMarket, '6mo');
        if (res.regularMarketPrice && res.regularMarketPrice > 0) {
          setFallbackPrice(res.regularMarketPrice);
        }
        const analyzed = analyzeEntrySuggestions(res.candles);
        const tech = analyzeTechnical(res.candles, {
          currentPrice: knownPrice ?? res.regularMarketPrice,
          ...intradayInput,
        });
        setTechnicalResult(tech);
        if (!analyzed) {
          setAdvisorError(`「${padded}」歷史日線不足 20 個交易日，無法完整運算均線位階。`);
        } else {
          setAdvisorResult(analyzed);
        }
      } catch (err) {
        setAdvisorError(
          err instanceof Error ? err.message : `暫時無法取得 ${padded} 的歷史 K 線資料`
        );
      } finally {
        setAdvisorLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setAdvisorVisible(false);
    setAdvisorLoading(false);
    setAdvisorError(null);
    setAdvisorResult(null);

    if (editingStock) {
      const padded = normalizeStockCode(editingStock.code);
      setMarket(editingStock.market);
      setCode(padded);
      setName(editingStock.name);
      setEntryPrice(editingStock.entryPrice !== null ? String(editingStock.entryPrice) : '');
      setTakeProfitPrice(
        editingStock.takeProfitPrice !== null ? String(editingStock.takeProfitPrice) : ''
      );
      setStopLossPrice(
        editingStock.stopLossPrice !== null ? String(editingStock.stopLossPrice) : ''
      );
      setNote(editingStock.note);
      setFallbackPrice(editingStock.currentPrice);
      autoSyncTpRef.current = editingStock.takeProfitPrice === null;
      autoSyncSlRef.current = editingStock.stopLossPrice === null;

      if (autoQueryAdvisor && padded) {
        void runEntryAdvisor(padded, editingStock.market, editingStock.currentPrice, {
          open: editingStock.intradayOpen,
          high: editingStock.intradayHigh,
          low: editingStock.intradayLow,
          avgPrice: editingStock.avgPrice,
          volumeLots: editingStock.intradayVolumeLots,
          tradeValue: editingStock.intradayTradeValue,
          inst3dNetLots: editingStock.inst3dNetLots,
          marginChangeLots: editingStock.marginChangeLots,
        });
      }
    } else if (prefillStock) {
      const padded = normalizeStockCode(prefillStock.code);
      setMarket(prefillStock.market);
      setCode(padded);
      setName(prefillStock.name ?? '');
      const initEntry =
        prefillStock.entryPrice !== null && prefillStock.entryPrice !== undefined
          ? String(prefillStock.entryPrice)
          : '';
      setEntryPrice(initEntry);
      setTakeProfitPrice(
        initEntry
          ? String(roundTwStockPrice(Number(initEntry) * DEFAULT_TP_MULTIPLIER))
          : ''
      );
      setStopLossPrice(
        prefillStock.stopLossPrice !== null && prefillStock.stopLossPrice !== undefined
          ? String(prefillStock.stopLossPrice)
          : ''
      );
      setNote(prefillStock.note ?? '');
      setFallbackPrice(prefillStock.currentPrice ?? null);
      autoSyncTpRef.current = !initEntry;
      autoSyncSlRef.current =
        prefillStock.stopLossPrice === null || prefillStock.stopLossPrice === undefined;

      if (autoQueryAdvisor && padded) {
        void runEntryAdvisor(padded, prefillStock.market, prefillStock.currentPrice ?? null);
      }
    } else {
      setMarket('TSE');
      setCode('');
      setName('');
      setEntryPrice('');
      setTakeProfitPrice('');
      setStopLossPrice('');
      setNote('');
      setFallbackPrice(null);
      autoSyncTpRef.current = true;
      autoSyncSlRef.current = true;
    }
  }, [isOpen, editingStock, prefillStock, autoQueryAdvisor, runEntryAdvisor]);

  if (!isOpen) return null;

  const applyAutoCalc = (rawEntry: string, forceOverwrite: boolean) => {
    const num = Number(rawEntry);
    if (!Number.isFinite(num) || num <= 0) return;

    const tp = roundTwStockPrice(num * DEFAULT_TP_MULTIPLIER);
    const sl = roundTwStockPrice(num * DEFAULT_SL_MULTIPLIER);

    if (forceOverwrite || autoSyncTpRef.current || takeProfitPrice.trim() === '') {
      setTakeProfitPrice(String(tp));
      autoSyncTpRef.current = true;
    }
    if (forceOverwrite || autoSyncSlRef.current || stopLossPrice.trim() === '') {
      setStopLossPrice(String(sl));
      autoSyncSlRef.current = true;
    }
  };

  const handleEntryPriceChange = (value: string) => {
    setEntryPrice(value);
    const trimmed = value.trim();
    if (trimmed === '') {
      if (autoSyncTpRef.current) setTakeProfitPrice('');
      if (autoSyncSlRef.current) setStopLossPrice('');
      return;
    }
    applyAutoCalc(trimmed, false);
  };

  const handleSelectSuggestedEntry = (price: number) => {
    const str = String(price);
    setEntryPrice(str);
    applyAutoCalc(str, true);
  };

  const handleApplySmartLevels = (entry: number, hardStop: number) => {
    const entryStr = String(entry);
    setEntryPrice(entryStr);
    setTakeProfitPrice(String(roundTwStockPrice(entry * DEFAULT_TP_MULTIPLIER)));
    setStopLossPrice(String(hardStop));
    autoSyncTpRef.current = true;
    autoSyncSlRef.current = false;
  };

  const handleQuickCalcClick = () => {
    const num = Number(entryPrice);
    if (!Number.isFinite(num) || num <= 0) {
      setError('請先輸入有效的「進場目標價」，再點擊自動計算停利/停損。');
      return;
    }
    setError(null);
    applyAutoCalc(entryPrice, true);
  };

  // 即時計算目前表單填寫的風報比文字
  const entryNum = Number(entryPrice);
  const tpNum = Number(takeProfitPrice);
  const slNum = Number(stopLossPrice);
  const hasCustomCalc =
    Number.isFinite(entryNum) &&
    entryNum > 0 &&
    Number.isFinite(tpNum) &&
    tpNum > 0 &&
    Number.isFinite(slNum) &&
    slNum > 0;

  const rewardPct = hasCustomCalc ? ((tpNum - entryNum) / entryNum) * 100 : 12;
  const riskPct = hasCustomCalc ? ((slNum - entryNum) / entryNum) * 100 : -5;
  const rewardLabel = `${rewardPct >= 0 ? '+' : ''}${Number(rewardPct.toFixed(1))}%`;
  const riskLabel = `${riskPct >= 0 ? '+' : ''}${Number(riskPct.toFixed(1))}%`;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedCode = normalizeStockCode(code);
    if (!trimmedCode) {
      setError('請輸入股票代號（例如 0050、2330、2344）');
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      await onSubmit({
        market,
        code: trimmedCode,
        name: name.trim(),
        entryPrice: entryPrice.trim() === '' ? '' : Number(entryPrice),
        takeProfitPrice: takeProfitPrice.trim() === '' ? '' : Number(takeProfitPrice),
        stopLossPrice: stopLossPrice.trim() === '' ? '' : Number(stopLossPrice),
        note: note.trim(),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '儲存失敗，請稍後再試');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-t-2xl border border-slate-800 bg-[#0f172a] shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <h3 className="text-base font-semibold text-slate-100">
            {editingStock
              ? `編輯價位・${editingStock.name || normalizeStockCode(editingStock.code)}`
              : '新增追蹤股票'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
            aria-label="關閉視窗"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="max-h-[85vh] overflow-y-auto px-5 py-4 space-y-4">
          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 py-2.5 text-sm text-rose-200">
              {error}
            </div>
          )}

          {/* 市場別 */}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">市場別</label>
            <div className="grid grid-cols-2 gap-2">
              {(['TSE', 'OTC'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMarket(m)}
                  className={`rounded-xl border py-2.5 text-sm font-semibold transition ${
                    market === m
                      ? m === 'TSE'
                        ? 'border-sky-500 bg-sky-500/20 text-sky-300'
                        : 'border-violet-500 bg-violet-500/20 text-violet-300'
                      : 'border-slate-700/80 bg-slate-900/60 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                  }`}
                >
                  {m === 'TSE' ? 'TSE 上市' : 'OTC 上櫃'}
                </button>
              ))}
            </div>
          </div>

          {/* 代號 & 名稱 */}
          <div className="space-y-2">
            {!editingStock && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-slate-400">快速帶入指數：</span>
                <button
                  type="button"
                  onClick={() => {
                    setMarket('TSE');
                    setCode('IX0001');
                    setName('加權指數');
                  }}
                  className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 font-semibold text-amber-200 transition hover:bg-amber-500/20"
                >
                  + 加權指數 IX0001
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMarket('OTC');
                    setCode('IX0043');
                    setName('櫃買指數');
                  }}
                  className="rounded-lg border border-violet-500/35 bg-violet-500/10 px-2 py-0.5 font-semibold text-violet-200 transition hover:bg-violet-500/20"
                >
                  + 櫃買指數 IX0043
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="stock-code" className="mb-1.5 block text-xs font-medium text-slate-300">
                  股票代號 <span className="text-rose-400">*</span>
                </label>
                <input
                  id="stock-code"
                  type="text"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  disabled={Boolean(editingStock)}
                  placeholder="如 0050、2344、IX0001"
                  required
                  className="w-full rounded-xl border border-slate-700 bg-slate-900/80 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                />
              </div>

              <div>
                <label htmlFor="stock-name" className="mb-1.5 block text-xs font-medium text-slate-300">
                  股票名稱（選填）
                </label>
                <input
                  id="stock-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="如 華邦電、加權指數"
                  className="w-full rounded-xl border border-slate-700 bg-slate-900/80 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* 價位區塊與智能查詢建議入場價 */}
          <div className="space-y-3 rounded-xl border border-slate-800/90 bg-slate-900/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => void runEntryAdvisor(code, market, fallbackPrice)}
                disabled={advisorLoading}
                className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/50 bg-sky-500/20 px-3 py-1.5 text-xs font-bold text-sky-200 shadow-sm shadow-sky-500/10 transition hover:bg-sky-500/30 active:scale-[0.98] disabled:opacity-60"
              >
                {advisorLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>🎯 智能查詢建議入場價</span>
              </button>

              <button
                type="button"
                onClick={handleQuickCalcClick}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-500/25 active:scale-[0.98]"
              >
                <span>✨ 依進場價自動計算停利/停損</span>
              </button>
            </div>

            {/* 建議入場價結果面板 */}
            {advisorVisible && (
              <EntryAdvisorPanel
                loading={advisorLoading}
                error={advisorError}
                result={advisorResult}
                technical={technicalResult}
                selectedPrice={Number.isFinite(entryNum) && entryNum > 0 ? entryNum : null}
                fallbackCurrentPrice={
                  fallbackPrice ?? (Number.isFinite(entryNum) && entryNum > 0 ? entryNum : null)
                }
                onSelectPrice={handleSelectSuggestedEntry}
                onApplySmartLevels={handleApplySmartLevels}
              />
            )}

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div>
                <label htmlFor="entry-price" className="mb-1 block text-xs font-medium text-sky-300">
                  進場目標價
                </label>
                <input
                  id="entry-price"
                  type="number"
                  step="0.01"
                  inputMode="decimal"
                  value={entryPrice}
                  onChange={(e) => handleEntryPriceChange(e.target.value)}
                  placeholder="輸入進場價可自動試算"
                  className="w-full rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="take-profit-price"
                  className="mb-1 block text-xs font-medium text-emerald-300"
                >
                  停利目標價
                </label>
                <input
                  id="take-profit-price"
                  type="number"
                  step="0.01"
                  inputMode="decimal"
                  value={takeProfitPrice}
                  onChange={(e) => {
                    autoSyncTpRef.current = e.target.value.trim() === '';
                    setTakeProfitPrice(e.target.value);
                  }}
                  placeholder="輸入進場價可自動試算"
                  className="w-full rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="stop-loss-price"
                  className="mb-1 block text-xs font-medium text-rose-300"
                >
                  停損防守價
                </label>
                <input
                  id="stop-loss-price"
                  type="number"
                  step="0.01"
                  inputMode="decimal"
                  value={stopLossPrice}
                  onChange={(e) => {
                    autoSyncSlRef.current = e.target.value.trim() === '';
                    setStopLossPrice(e.target.value);
                  }}
                  placeholder="輸入進場價可自動試算"
                  className="w-full rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-rose-500 focus:outline-none"
                />
              </div>
            </div>

            <p className="text-[11px] leading-relaxed text-slate-400">
              目前風報比預估：獲利空間{' '}
              <span className="font-mono font-semibold text-emerald-300">{rewardLabel}</span> / 最大風險{' '}
              <span className="font-mono font-semibold text-rose-300">{riskLabel}</span>
              （可直接手動微調數字）
            </p>
          </div>

          {/* 備註 */}
          <div>
            <label htmlFor="stock-note" className="mb-1.5 block text-xs font-medium text-slate-300">
              交易計畫 / 備註
            </label>
            <textarea
              id="stock-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="例如：回測月線低基期分批進場，跌破前低嚴格停損"
              className="w-full resize-none rounded-xl border border-slate-700 bg-slate-900/80 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>

          {/* 操作按鈕 */}
          <div className="flex gap-2.5 pt-2 pb-safe">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="flex-1 rounded-xl border border-slate-700 bg-slate-800/70 py-3 text-sm font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-sky-500 py-3 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 active:scale-[0.99] disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{editingStock ? '儲存變更' : '加入追蹤'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
