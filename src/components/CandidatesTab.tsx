import { useState } from 'react';
import {
  CandlestickChart,
  Check,
  Loader2,
  PlusCircle,
  Search,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type { CandidateItem, SelectedChartStock, UpsertStockPayload } from '../types';
import {
  formatLots,
  formatPrice,
  formatSignedLots,
  formatSignedPct,
} from '../utils/stockHelpers';
import { StockModal, type StockModalPrefill } from './StockModal';

interface CandidatesTabProps {
  candidates: CandidateItem[];
  watchlistCodes: Set<string>;
  onQuickAdd: (payload: UpsertStockPayload) => Promise<void>;
  onViewChart: (stock: SelectedChartStock) => void;
}

export function CandidatesTab({
  candidates,
  watchlistCodes,
  onQuickAdd,
  onViewChart,
}: CandidatesTabProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [addingCode, setAddingCode] = useState<string | null>(null);
  const [advisorPrefill, setAdvisorPrefill] = useState<StockModalPrefill | null>(null);

  const handleOpenAdvisor = (item: CandidateItem) => {
    setAdvisorPrefill({
      market: item.market,
      code: item.code,
      name: item.name,
      currentPrice: item.close,
      stopLossPrice: item.stopRef,
      note: `盤後低基期轉強篩選 (${item.date || '近期'})・20日位階 ${
        item.posPct !== null ? `${item.posPct.toFixed(1)}%` : '—'
      }`,
    });
  };

  const filtered = candidates.filter((item) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      item.code.toLowerCase().includes(q) ||
      item.name.toLowerCase().includes(q) ||
      item.date.toLowerCase().includes(q)
    );
  });

  const handleQuickAdd = async (item: CandidateItem) => {
    setAddingCode(item.code);
    try {
      await onQuickAdd({
        market: item.market,
        code: item.code,
        name: item.name,
        entryPrice: item.close ?? '',
        takeProfitPrice: '',
        stopLossPrice: item.stopRef ?? '',
        note: `盤後低基期轉強篩選 (${item.date || '近期'})・20日位階 ${
          item.posPct !== null ? `${item.posPct.toFixed(1)}%` : '—'
        }`,
      });
    } finally {
      setAddingCode(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-100">低基期轉強潛力股</h2>
            <p className="text-xs text-slate-400">
              盤後自動篩選符合量能與位階條件之標的，共 {candidates.length} 檔
            </p>
          </div>
        </div>
      </div>

      {candidates.length > 0 && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="篩選代號、名稱或日期..."
            className="w-full rounded-xl border border-slate-800 bg-[#0d1321] py-2.5 pl-10 pr-4 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500/70 focus:outline-none"
          />
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-[#0d1321]/60 px-6 py-14 text-center">
          <TrendingUp className="mx-auto mb-3 h-8 w-8 text-slate-600" />
          <p className="text-sm font-medium text-slate-300">
            {candidates.length === 0
              ? '目前尚無盤後篩出的低基期潛力股資料。'
              : '找不到符合搜尋條件的潛力股。'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            可至「篩選條件與通知設定」調整門檻參數，或等待下次盤後排程更新。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filtered.map((item) => {
            const isTracked = watchlistCodes.has(item.code);
            const isAdding = addingCode === item.code;
            const changePositive = (item.changePct ?? 0) > 0;
            const changeNegative = (item.changePct ?? 0) < 0;
            const instPositive = (item.instNetLots ?? 0) > 0;
            const instNegative = (item.instNetLots ?? 0) < 0;
            const posClamped = Math.max(0, Math.min(100, item.posPct ?? 0));

            return (
              <article
                key={`${item.date}-${item.code}`}
                className="rounded-2xl border border-slate-800/90 bg-[#0d1321] p-4 shadow-md shadow-black/20 transition hover:border-slate-700"
              >
                {/* 標題列 */}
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
                    {item.date && (
                      <div className="mt-1 text-xs text-slate-500">篩選日期：{item.date}</div>
                    )}
                  </div>

                  <div className="shrink-0 text-right">
                    <div className="font-mono text-lg font-bold text-white tabular-nums">
                      {formatPrice(item.close)}
                    </div>
                    <div
                      className={`font-mono text-xs font-bold tabular-nums ${
                        changePositive
                          ? 'text-rose-400'
                          : changeNegative
                            ? 'text-emerald-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {formatSignedPct(item.changePct)}
                    </div>
                  </div>
                </div>

                {/* 關鍵數據格 */}
                <div className="mt-3.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-xl bg-slate-900/80 px-2.5 py-2">
                    <div className="text-[11px] text-slate-400">量能倍數</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-amber-300 tabular-nums">
                      {item.volRatio !== null ? `${item.volRatio.toFixed(2)}x` : '—'}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500">
                      {formatLots(item.volLots)} 張
                    </div>
                  </div>

                  <div className="rounded-xl bg-slate-900/80 px-2.5 py-2">
                    <div className="text-[11px] text-slate-400">20日位階</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-sky-300 tabular-nums">
                      {item.posPct !== null ? `${item.posPct.toFixed(1)}%` : '—'}
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-sky-400"
                        style={{ width: `${posClamped}%` }}
                      />
                    </div>
                  </div>

                  <div className="rounded-xl bg-slate-900/80 px-2.5 py-2">
                    <div className="text-[11px] text-slate-400">三大法人</div>
                    <div
                      className={`mt-0.5 font-mono text-sm font-bold tabular-nums ${
                        instPositive
                          ? 'text-rose-400'
                          : instNegative
                            ? 'text-emerald-400'
                            : 'text-slate-300'
                      }`}
                    >
                      {formatSignedLots(item.instNetLots)}
                    </div>
                    <div className="text-[10px] text-slate-500">買賣超(張)</div>
                  </div>

                  <div className="rounded-xl border border-rose-500/20 bg-rose-500/5 px-2.5 py-2">
                    <div className="text-[11px] text-rose-300/90">參考防守價</div>
                    <div className="mt-0.5 font-mono text-sm font-bold text-rose-200 tabular-nums">
                      {formatPrice(item.stopRef)}
                    </div>
                    <div className="text-[10px] text-slate-500">自動帶入停損</div>
                  </div>
                </div>

                {/* 操作按鈕 */}
                <div className="mt-3.5 grid grid-cols-3 gap-2 border-t border-slate-800/80 pt-3">
                  <button
                    type="button"
                    onClick={() =>
                      onViewChart({
                        market: item.market,
                        code: item.code,
                        name: item.name,
                      })
                    }
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-700 bg-slate-800/70 py-2.5 text-xs font-semibold text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 active:scale-[0.98]"
                  >
                    <CandlestickChart className="h-3.5 w-3.5 text-sky-400" />
                    <span>K 線圖</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleOpenAdvisor(item)}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-sky-500/40 bg-sky-500/15 py-2.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 active:scale-[0.98]"
                  >
                    <span>🎯 建議入場</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleQuickAdd(item)}
                    disabled={isAdding}
                    className={`inline-flex items-center justify-center gap-1 rounded-xl py-2.5 text-xs font-semibold transition active:scale-[0.98] disabled:opacity-60 ${
                      isTracked
                        ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                        : 'bg-sky-500 text-slate-950 hover:bg-sky-400'
                    }`}
                  >
                    {isAdding ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : isTracked ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <PlusCircle className="h-3.5 w-3.5" />
                    )}
                    <span>{isTracked ? '更新追蹤' : '一鍵追蹤'}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <StockModal
        isOpen={Boolean(advisorPrefill)}
        editingStock={null}
        prefillStock={advisorPrefill}
        autoQueryAdvisor
        onClose={() => setAdvisorPrefill(null)}
        onSubmit={onQuickAdd}
      />
    </div>
  );
}
