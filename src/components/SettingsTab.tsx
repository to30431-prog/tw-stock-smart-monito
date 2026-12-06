import { useEffect, useState, type FormEvent } from 'react';
import { Bell, Loader2, Mail, Save, SlidersHorizontal } from 'lucide-react';
import type { SettingsData } from '../types';

interface SettingsTabProps {
  settings: SettingsData;
  onSaveSettings: (next: SettingsData) => Promise<void>;
}

export function SettingsTab({ settings, onSaveSettings }: SettingsTabProps) {
  const [form, setForm] = useState<SettingsData>(settings);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveSettings(form);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="mx-auto max-w-2xl space-y-4">
      {/* 盤中到價提醒設定 */}
      <section className="rounded-2xl border border-slate-800/90 bg-[#0d1321] p-5 shadow-md shadow-black/20">
        <div className="mb-4 flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
            <Bell className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-100">盤中到價提醒設定</h2>
            <p className="text-xs text-slate-400">控制 Google Apps Script 自動寄發到價通知</p>
          </div>
        </div>

        <div className="space-y-4">
          {/* 開關 */}
          <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-3.5">
            <div>
              <div className="text-sm font-semibold text-slate-100">啟用盤中到價提醒</div>
              <div className="text-xs text-slate-400">
                {form.enableAlert
                  ? '目前啟用中：盤中觸及進場、停利或停損價將寄信通知'
                  : '目前暫停中：不寄發任何盤中到價通知'}
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={form.enableAlert}
              onClick={() => setForm((prev) => ({ ...prev, enableAlert: !prev.enableAlert }))}
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                form.enableAlert ? 'bg-emerald-500' : 'bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                  form.enableAlert ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {/* 通知信箱 */}
          <div>
            <label
              htmlFor="recipient-email"
              className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-300"
            >
              <Mail className="h-3.5 w-3.5 text-slate-400" />
              <span>通知收件信箱</span>
            </label>
            <input
              id="recipient-email"
              type="email"
              value={form.recipientEmail}
              onChange={(e) => setForm((prev) => ({ ...prev, recipientEmail: e.target.value }))}
              placeholder="yourname@gmail.com"
              className="w-full rounded-xl border border-slate-700 bg-slate-900/80 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* 低基期選股門檻 */}
      <section className="rounded-2xl border border-slate-800/90 bg-[#0d1321] p-5 shadow-md shadow-black/20">
        <div className="mb-4 flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
            <SlidersHorizontal className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-100">低基期選股門檻參數</h2>
            <p className="text-xs text-slate-400">調整盤後自動篩選潛力股的條件標準</p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="min-volume-lots"
              className="mb-1.5 block text-xs font-medium text-slate-300"
            >
              最低成交量（張）
            </label>
            <input
              id="min-volume-lots"
              type="number"
              min="0"
              step="100"
              inputMode="numeric"
              value={form.minVolumeLots}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, minVolumeLots: Number(e.target.value) }))
              }
              className="w-full rounded-xl border border-slate-700 bg-slate-900/80 px-3.5 py-2.5 font-mono text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="vol-ratio-min"
              className="mb-1.5 block text-xs font-medium text-slate-300"
            >
              量能放大倍數（倍）
            </label>
            <input
              id="vol-ratio-min"
              type="number"
              min="0"
              step="0.1"
              inputMode="decimal"
              value={form.volRatioMin}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, volRatioMin: Number(e.target.value) }))
              }
              className="w-full rounded-xl border border-slate-700 bg-slate-900/80 px-3.5 py-2.5 font-mono text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="max-pos-20d"
              className="mb-1.5 block text-xs font-medium text-slate-300"
            >
              20 日位階上限（%）
            </label>
            <input
              id="max-pos-20d"
              type="number"
              min="0"
              max="100"
              step="1"
              inputMode="decimal"
              value={form.maxPosIn20d}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, maxPosIn20d: Number(e.target.value) }))
              }
              className="w-full rounded-xl border border-slate-700 bg-slate-900/80 px-3.5 py-2.5 font-mono text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="min-change-pct"
              className="mb-1.5 block text-xs font-medium text-slate-300"
            >
              單日最低漲幅（%）
            </label>
            <input
              id="min-change-pct"
              type="number"
              step="0.1"
              inputMode="decimal"
              value={form.minChangePct}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, minChangePct: Number(e.target.value) }))
              }
              className="w-full rounded-xl border border-slate-700 bg-slate-900/80 px-3.5 py-2.5 font-mono text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="max-change-pct"
              className="mb-1.5 block text-xs font-medium text-slate-300"
            >
              單日最高漲幅（%）
            </label>
            <input
              id="max-change-pct"
              type="number"
              step="0.1"
              inputMode="decimal"
              value={form.maxChangePct}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, maxChangePct: Number(e.target.value) }))
              }
              className="w-full rounded-xl border border-slate-700 bg-slate-900/80 px-3.5 py-2.5 font-mono text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
            />
          </div>
        </div>
      </section>

      <button
        type="submit"
        disabled={saving}
        className="flex w-full items-center justify-center gap-2 rounded-2xl bg-sky-500 py-3.5 text-sm font-bold text-slate-950 shadow-lg shadow-sky-500/20 transition hover:bg-sky-400 active:scale-[0.99] disabled:opacity-60"
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        <span>{saving ? '儲存設定中...' : '儲存設定至 Google 試算表'}</span>
      </button>
    </form>
  );
}
