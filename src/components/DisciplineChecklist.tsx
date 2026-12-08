import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { AutoChecklistResult } from '../utils/technicalAnalyzer';

const MANUAL_ITEMS = [
  { id: 'lowBase', text: '目前是回測支撐低基期，而非連漲噴出追高？' },
  { id: 'stopLossReady', text: '已填好進場後的停損防守價？' },
  { id: 'macroSafe', text: '大盤與美股費半無系統性重挫？' },
] as const;

interface DisciplineChecklistProps {
  autoChecklist?: AutoChecklistResult | null;
  extraRiskAlerts?: string[];
  stockLabel?: string;
}

export function DisciplineChecklist({
  autoChecklist = null,
  extraRiskAlerts = [],
  stockLabel,
}: DisciplineChecklistProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [manualChecked, setManualChecked] = useState<Record<string, boolean>>({
    lowBase: false,
    stopLossReady: false,
    macroSafe: false,
  });

  const isAutoMode = Boolean(autoChecklist);
  const passCount = autoChecklist
    ? autoChecklist.passCount
    : Object.values(manualChecked).filter(Boolean).length;
  const allPassed = passCount === 3;

  const badgeStyle = allPassed
    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35'
    : passCount === 2
      ? 'bg-amber-500/15 text-amber-300 border border-amber-500/35'
      : 'bg-rose-500/15 text-rose-300 border border-rose-500/35';

  return (
    <section className="overflow-hidden rounded-xl border border-slate-800/90 bg-[#0d1321] shadow-sm shadow-black/20">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition hover:bg-slate-800/40 active:bg-slate-800/60"
      >
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${
              allPassed
                ? 'bg-emerald-500/20 text-emerald-400'
                : 'bg-amber-500/15 text-amber-400'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
          </div>
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span className="truncate text-xs font-semibold text-slate-100">
              防衝動 3 題檢查表{stockLabel ? `・${stockLabel}` : ''}
            </span>
            <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${badgeStyle}`}>
              {isAutoMode ? `自動 ${passCount}/3 綠燈` : `${passCount}/3`}
            </span>
            {extraRiskAlerts.length > 0 && (
              <span className="shrink-0 rounded-full border border-rose-500/45 bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-rose-300">
                ⚠️ 風險警戒
              </span>
            )}
          </div>
        </div>

        <span className="shrink-0 text-slate-400">
          {isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </span>
      </button>

      {isOpen && (
        <div className="border-t border-slate-800/80 px-3 py-2.5 space-y-2">
          {autoChecklist ? (
            <>
              {autoChecklist.items.map((item) => (
                <div
                  key={item.id}
                  className={`flex items-start gap-2.5 rounded-xl border px-3 py-2 text-xs ${
                    item.passed
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-100'
                      : 'border-rose-500/35 bg-rose-500/10 text-rose-100'
                  }`}
                >
                  {item.passed ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  ) : (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                  )}
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-semibold">{item.label}</div>
                    <div className="text-[11px] opacity-85">{item.detail}</div>
                  </div>
                </div>
              ))}

              {autoChecklist.allPassed ? (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-200">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>✅ 3/3 綠燈全過，符合紀律可按計畫執行</span>
                </div>
              ) : (
                <div className="rounded-xl border border-amber-500/45 bg-amber-500/15 px-3 py-2 text-xs text-amber-100 space-y-1">
                  <div className="flex items-center gap-1.5 font-bold text-amber-300">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>尚未達 3/3 綠燈，建議暫緩進場：</span>
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5 text-[11px] text-amber-200/95">
                    {autoChecklist.pauseReasons.map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                </div>
              )}

              {extraRiskAlerts.length > 0 && (
                <div className="rounded-xl border border-rose-500/45 bg-rose-500/15 px-3 py-2 text-xs text-rose-100 space-y-1">
                  <div className="flex items-center gap-1.5 font-bold text-rose-300">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>額外風控警戒提醒：</span>
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5 text-[11px] text-rose-200">
                    {extraRiskAlerts.map((alert) => (
                      <li key={alert}>{alert}</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : (
            <>
              {MANUAL_ITEMS.map((item, idx) => {
                const isChecked = manualChecked[item.id];
                return (
                  <label
                    key={item.id}
                    className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 transition select-none ${
                      isChecked
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-100'
                        : 'border-slate-800 bg-slate-900/60 text-slate-200 hover:border-slate-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() =>
                        setManualChecked((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                      }
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-600 bg-slate-800 text-emerald-500 accent-emerald-500"
                    />
                    <span className="text-xs leading-relaxed">
                      <span className="mr-1 font-semibold text-slate-400">({idx + 1})</span>
                      {item.text}
                    </span>
                  </label>
                );
              })}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                {allPassed ? (
                  <div className="flex flex-1 items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-300">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>✅ 符合紀律，可按計畫執行</span>
                  </div>
                ) : (
                  <div className="flex-1 text-[11px] text-slate-400">
                    請完成全部 3 項檢查再下單，守住交易紀律。
                  </div>
                )}

                {passCount > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setManualChecked({ lowBase: false, stopLossReady: false, macroSafe: false })
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/70 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>重置</span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
