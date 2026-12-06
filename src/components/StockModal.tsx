import { useEffect, useState, type FormEvent } from 'react';
import { Loader2, X } from 'lucide-react';
import type { MarketType, UpsertStockPayload, WatchlistItem } from '../types';
import { normalizeStockCode } from '../utils/stockHelpers';

interface StockModalProps {
  isOpen: boolean;
  editingStock: WatchlistItem | null;
  onClose: () => void;
  onSubmit: (payload: UpsertStockPayload) => Promise<void>;
}

export function StockModal({ isOpen, editingStock, onClose, onSubmit }: StockModalProps) {
  const [market, setMarket] = useState<MarketType>('TSE');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [entryPrice, setEntryPrice] = useState('');
  const [takeProfitPrice, setTakeProfitPrice] = useState('');
  const [stopLossPrice, setStopLossPrice] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (editingStock) {
      setMarket(editingStock.market);
      setCode(editingStock.code);
      setName(editingStock.name);
      setEntryPrice(editingStock.entryPrice !== null ? String(editingStock.entryPrice) : '');
      setTakeProfitPrice(
        editingStock.takeProfitPrice !== null ? String(editingStock.takeProfitPrice) : ''
      );
      setStopLossPrice(
        editingStock.stopLossPrice !== null ? String(editingStock.stopLossPrice) : ''
      );
      setNote(editingStock.note);
    } else {
      setMarket('TSE');
      setCode('');
      setName('');
      setEntryPrice('');
      setTakeProfitPrice('');
      setStopLossPrice('');
      setNote('');
    }
  }, [isOpen, editingStock]);

  if (!isOpen) return null;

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
        className="w-full max-w-lg rounded-t-2xl border border-slate-800 bg-[#0f172a] shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <h3 className="text-base font-semibold text-slate-100">
            {editingStock ? `編輯價位・${editingStock.name || editingStock.code}` : '新增追蹤股票'}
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

        <form onSubmit={handleSubmit} className="max-h-[82vh] overflow-y-auto px-5 py-4 space-y-4">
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
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="stock-code" className="mb-1.5 block text-xs font-medium text-slate-300">
                股票代號 <span className="text-rose-400">*</span>
              </label>
              <input
                id="stock-code"
                type="text"
                inputMode="numeric"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                disabled={Boolean(editingStock)}
                placeholder="如 2344"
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
                placeholder="如 華邦電"
                className="w-full rounded-xl border border-slate-700 bg-slate-900/80 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          {/* 三價位 */}
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="entry-price" className="mb-1.5 block text-xs font-medium text-sky-300">
                進場目標價
              </label>
              <input
                id="entry-price"
                type="number"
                step="0.01"
                inputMode="decimal"
                value={entryPrice}
                onChange={(e) => setEntryPrice(e.target.value)}
                placeholder="20.5"
                className="w-full rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="take-profit-price"
                className="mb-1.5 block text-xs font-medium text-emerald-300"
              >
                停利目標價
              </label>
              <input
                id="take-profit-price"
                type="number"
                step="0.01"
                inputMode="decimal"
                value={takeProfitPrice}
                onChange={(e) => setTakeProfitPrice(e.target.value)}
                placeholder="25.0"
                className="w-full rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="stop-loss-price"
                className="mb-1.5 block text-xs font-medium text-rose-300"
              >
                停損防守價
              </label>
              <input
                id="stop-loss-price"
                type="number"
                step="0.01"
                inputMode="decimal"
                value={stopLossPrice}
                onChange={(e) => setStopLossPrice(e.target.value)}
                placeholder="18.8"
                className="w-full rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-rose-500 focus:outline-none"
              />
            </div>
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
