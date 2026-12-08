import { AlertCircle, Calculator, Check, Loader2, Sparkles } from 'lucide-react';
import type { EntryAdvisorResult } from '../utils/entryAdvisor';
import type { TechnicalAnalysisResult } from '../utils/technicalAnalyzer';
import { formatPrice, roundTwStockPrice } from '../utils/stockHelpers';

interface EntryAdvisorPanelProps {
  loading: boolean;
  error: string | null;
  result: EntryAdvisorResult | null;
  technical?: TechnicalAnalysisResult | null;
  selectedPrice: number | null;
  fallbackCurrentPrice?: number | null;
  onSelectPrice: (price: number) => void;
  onApplySmartLevels?: (entryPrice: number, stopLossPrice: number) => void;
}

export function EntryAdvisorPanel({
  loading,
  error,
  result,
  technical = null,
  selectedPrice,
  fallbackCurrentPrice,
  onSelectPrice,
  onApplySmartLevels,
}: EntryAdvisorPanelProps) {
  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-4 text-xs font-medium text-sky-200">
        <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
        <span>正在抓取近 6 個月日 K 線並運算均線、VWAP 與支撐位階...</span>
      </div>
    );
  }

  if (error || !result) {
    const refPrice =
      fallbackCurrentPrice && fallbackCurrentPrice > 0 ? fallbackCurrentPrice : null;
    const fallbackEntry = refPrice ? roundTwStockPrice(refPrice * 0.96) : null;

    return (
      <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 space-y-2.5">
        <div className="flex items-start gap-2 text-xs text-amber-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div className="space-y-1">
            <p className="font-semibold">
              {error || '目前無法取得足夠的歷史 K 線資料（需至少 20 個交易日）'}
            </p>
            <p className="text-[11px] text-amber-200/80">
              冷門股或新上市標的可能暫無完整日線，可使用現價 -4% 作為保守試算參考。
            </p>
          </div>
        </div>

        {fallbackEntry !== null && refPrice !== null && (
          <button
            type="button"
            onClick={() => onSelectPrice(fallbackEntry)}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/20 px-3 py-2 text-xs font-semibold text-amber-100 transition hover:bg-amber-500/30 active:scale-[0.99]"
          >
            <Calculator className="h-3.5 w-3.5" />
            <span>
              依現價 ({formatPrice(refPrice)}) -4% 試算 → 套用 {formatPrice(fallbackEntry)}
            </span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2.5 rounded-xl border border-sky-500/30 bg-[#0b1324] p-3">
      {/* 智能技術分析點位與三段診斷 */}
      {technical && (
        <div className="space-y-2 rounded-xl border border-indigo-500/35 bg-indigo-500/10 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-200">
              <Sparkles className="h-3.5 w-3.5 text-amber-300" />
              <span>智能決策點位（防衝動 {technical.checklist.passCount}/3 綠燈）</span>
            </div>

            {onApplySmartLevels && (
              <button
                type="button"
                onClick={() =>
                  onApplySmartLevels(
                    technical.levels.suggestedEntry,
                    technical.levels.hardStopLoss
                  )
                }
                className="rounded-lg bg-sky-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 transition hover:bg-sky-400 active:scale-[0.98]"
              >
                一鍵帶入觀察價＋硬停損
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px] sm:grid-cols-4">
            <div className="rounded-lg bg-slate-900/70 px-2 py-1">
              <div className="text-[10px] text-sky-300">建議觀察價</div>
              <div className="font-bold text-white tabular-nums">
                {formatPrice(technical.levels.suggestedEntry)}
              </div>
            </div>
            <div className="rounded-lg bg-slate-900/70 px-2 py-1">
              <div className="text-[10px] text-rose-300">硬停損 (×0.985)</div>
              <div className="font-bold text-rose-200 tabular-nums">
                {formatPrice(technical.levels.hardStopLoss)}
              </div>
            </div>
            <div className="rounded-lg bg-slate-900/70 px-2 py-1">
              <div className="text-[10px] text-slate-400">防守支撐</div>
              <div className="font-bold text-slate-200 tabular-nums">
                {formatPrice(technical.levels.defenseSupport)}
              </div>
            </div>
            <div className="rounded-lg bg-slate-900/70 px-2 py-1">
              <div className="text-[10px] text-amber-300">第一壓力區</div>
              <div className="font-bold text-amber-200 tabular-nums">
                {formatPrice(technical.levels.firstResistance)}
              </div>
            </div>
          </div>

          <div className="space-y-0.5 text-[11px] leading-snug text-slate-300">
            <p>{technical.diagnosis.dailyLine}</p>
            <p>{technical.diagnosis.intradayLine}</p>
            <p className="font-medium text-sky-200">{technical.diagnosis.actionLine}</p>
          </div>
        </div>
      )}

      {/* 技術指標摘要列 */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-slate-800/80 pb-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-slate-300 tabular-nums">
          <span>
            收盤 <strong className="text-white">{formatPrice(result.latestClose)}</strong>
          </span>
          {result.ma5 !== null && (
            <span className="text-amber-300">MA5 {formatPrice(result.ma5)}</span>
          )}
          {result.ma20 !== null && (
            <span className="text-sky-300">MA20 {formatPrice(result.ma20)}</span>
          )}
          {result.ma60 !== null && (
            <span className="text-purple-300">MA60 {formatPrice(result.ma60)}</span>
          )}
        </div>
        <span className="text-[10px] text-slate-500">或點擊下方波段方案套用</span>
      </div>

      {/* 三方案建議卡片 */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {result.plans.map((plan) => {
          const isPicked = selectedPrice !== null && Math.abs(selectedPrice - plan.price) < 0.005;
          const accentClasses =
            plan.accent === 'sky'
              ? isPicked
                ? 'border-sky-400 bg-sky-500/20 ring-1 ring-sky-400/40'
                : 'border-sky-500/30 bg-sky-500/5 hover:border-sky-400/70 hover:bg-sky-500/15'
              : plan.accent === 'emerald'
                ? isPicked
                  ? 'border-emerald-400 bg-emerald-500/20 ring-1 ring-emerald-400/40'
                  : 'border-emerald-500/30 bg-emerald-500/5 hover:border-emerald-400/70 hover:bg-emerald-500/15'
                : isPicked
                  ? 'border-violet-400 bg-violet-500/20 ring-1 ring-violet-400/40'
                  : 'border-violet-500/30 bg-violet-500/5 hover:border-violet-400/70 hover:bg-violet-500/15';

          const badgeColor =
            plan.accent === 'sky'
              ? 'text-sky-300'
              : plan.accent === 'emerald'
                ? 'text-emerald-300'
                : 'text-violet-300';

          return (
            <button
              key={plan.id}
              type="button"
              onClick={() => onSelectPrice(plan.price)}
              className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition active:scale-[0.98] ${accentClasses}`}
            >
              <div className="flex w-full items-center justify-between gap-1">
                <span className={`text-[11px] font-bold ${badgeColor}`}>{plan.badge}</span>
                {isPicked && <Check className="h-3.5 w-3.5 text-white" />}
              </div>

              <div className="mt-0.5 text-[11px] font-medium text-slate-300">{plan.title}</div>

              <div className="mt-1.5 flex items-baseline gap-1.5">
                <span className="font-mono text-base font-bold text-white tabular-nums">
                  {formatPrice(plan.price)}
                </span>
                <span className="font-mono text-[11px] font-semibold text-emerald-300 tabular-nums">
                  {plan.diffPct > 0 ? `+${plan.diffPct}%` : `${plan.diffPct}%`}
                </span>
              </div>

              <p className="mt-1 text-[10px] leading-snug text-slate-400">{plan.reason}</p>
            </button>
          );
        })}
      </div>
    </div>
  );
}
