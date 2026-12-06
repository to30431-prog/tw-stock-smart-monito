import { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, RotateCcw, ShieldCheck } from 'lucide-react';

const CHECKLIST_ITEMS = [
  {
    id: 'lowBase',
    text: '目前是回測支撐低基期，而非連漲噴出追高？',
  },
  {
    id: 'stopLossReady',
    text: '已填好進場後的停損防守價？',
  },
  {
    id: 'macroSafe',
    text: '大盤與美股費半無系統性重挫？',
  },
] as const;

export function DisciplineChecklist() {
  const [isOpen, setIsOpen] = useState(false);
  const [checked, setChecked] = useState<Record<string, boolean>>({
    lowBase: false,
    stopLossReady: false,
    macroSafe: false,
  });

  const checkedCount = Object.values(checked).filter(Boolean).length;
  const allChecked = checkedCount === CHECKLIST_ITEMS.length;

  const toggleItem = (id: string) => {
    setChecked((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleReset = () => {
    setChecked({
      lowBase: false,
      stopLossReady: false,
      macroSafe: false,
    });
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-800/90 bg-[#0d1321] shadow-md shadow-black/20">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-slate-800/40 active:bg-slate-800/60"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
              allChecked
                ? 'bg-emerald-500/20 text-emerald-400'
                : 'bg-amber-500/15 text-amber-400'
            }`}
          >
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-semibold text-slate-100">
                下單前「防衝動 3 題檢查表」
              </span>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  allChecked
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                    : 'bg-slate-800 text-slate-300 border border-slate-700'
                }`}
              >
                {checkedCount} / 3
              </span>
            </div>
            <p className="truncate text-xs text-slate-400">
              {allChecked ? '✅ 符合紀律，可按計畫執行' : '點擊展開確認紀律，避免情緒化追高殺低'}
            </p>
          </div>
        </div>

        <span className="shrink-0 text-slate-400">
          {isOpen ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
        </span>
      </button>

      {isOpen && (
        <div className="border-t border-slate-800/80 px-4 py-3.5 space-y-2.5">
          {CHECKLIST_ITEMS.map((item, idx) => {
            const isChecked = checked[item.id];
            return (
              <label
                key={item.id}
                className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition select-none ${
                  isChecked
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-100'
                    : 'border-slate-800 bg-slate-900/60 text-slate-200 hover:border-slate-700'
                }`}
              >
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={() => toggleItem(item.id)}
                  className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-600 bg-slate-800 text-emerald-500 accent-emerald-500 focus:ring-emerald-500/40"
                />
                <span className="text-sm leading-relaxed">
                  <span className="mr-1 font-semibold text-slate-400">({idx + 1})</span>
                  {item.text}
                </span>
              </label>
            );
          })}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {allChecked ? (
              <div className="flex flex-1 items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2.5 text-sm font-semibold text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>✅ 符合紀律，可按計畫執行</span>
              </div>
            ) : (
              <div className="flex-1 text-xs text-slate-400">
                請完成全部 3 項檢查再下單，守住交易紀律。
              </div>
            )}

            {checkedCount > 0 && (
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>重置勾選</span>
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
