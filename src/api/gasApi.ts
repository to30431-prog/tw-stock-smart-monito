import type {
  AllDataResponse,
  CandidateItem,
  MarketType,
  SettingsData,
  UpsertStockPayload,
  WatchlistItem,
} from '../types';
import { normalizeStockCode } from '../utils/stockHelpers';

export const DEFAULT_GAS_API_URL =
  'https://script.google.com/macros/s/AKfycbyDE2V7GSdxPTFlt4tWbbtPSu583ASrWu7l33kXmK_AZmIiU9FBhFcx7J7GXMJTTAAn/exec';

export const API_URL: string =
  (import.meta.env.VITE_GAS_API_URL?.trim() || '') || DEFAULT_GAS_API_URL;

export const DEFAULT_SETTINGS: SettingsData = {
  recipientEmail: '',
  enableAlert: true,
  minVolumeLots: 1000,
  volRatioMin: 1.5,
  maxPosIn20d: 45,
  minChangePct: 1,
  maxChangePct: 7,
};

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function toNumber(value: unknown, fallback: number): number {
  const num = toNullableNumber(value);
  return num === null ? fallback : num;
}

function toBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes') return true;
    if (lower === 'false' || lower === '0' || lower === 'no') return false;
  }
  if (typeof value === 'number') return value !== 0;
  return fallback;
}

function toMarket(value: unknown): MarketType {
  const raw = String(value ?? '').trim().toUpperCase();
  if (raw === 'OTC' || raw === 'TPEX' || raw === '上櫃') return 'OTC';
  return 'TSE';
}

function normalizeWatchlistItem(raw: Record<string, unknown>): WatchlistItem {
  const inst3dNetLots = toNullableNumber(
    raw.inst3dNetLots ?? raw.inst3dLots ?? raw.instNetLots ?? raw.instNet3d
  );

  return {
    market: toMarket(raw.market),
    code: normalizeStockCode(raw.code),
    name: String(raw.name ?? '').trim(),
    currentPrice: toNullableNumber(raw.currentPrice),
    change: toNullableNumber(raw.change),
    changePct: toNullableNumber(raw.changePct ?? raw.changePercent),
    entryPrice: toNullableNumber(raw.entryPrice),
    takeProfitPrice: toNullableNumber(raw.takeProfitPrice),
    stopLossPrice: toNullableNumber(raw.stopLossPrice),
    invalidationPrice: toNullableNumber(raw.invalidationPrice),
    inst3dNetLots,
    marginChangeLots: toNullableNumber(raw.marginChangeLots ?? raw.marginNetLots ?? raw.marginDiff),
    instSummary: String(raw.instSummary ?? '').trim(),
    volumePriceTag: String(raw.volumePriceTag ?? '').trim(),
    fundamentalLight: String(raw.fundamentalLight ?? '').trim(),
    fundamentalNote: String(raw.fundamentalNote ?? '').trim(),
    revenueYoY: toNullableNumber(raw.revenueYoY ?? raw.revYoY ?? raw.yoy),
    pe: toNullableNumber(raw.pe ?? raw.per ?? raw.peRatio),
    dividendYield: toNullableNumber(raw.dividendYield ?? raw.yieldPct ?? raw.yield),
    notifiedStatus: String(raw.notifiedStatus ?? '').trim(),
    lastNotifiedAt: String(raw.lastNotifiedAt ?? '').trim(),
    note: String(raw.note ?? '').trim(),
  };
}

function normalizeCandidateItem(raw: Record<string, unknown>): CandidateItem {
  return {
    date: String(raw.date ?? '').trim(),
    market: toMarket(raw.market),
    code: normalizeStockCode(raw.code),
    name: String(raw.name ?? '').trim(),
    close: toNullableNumber(raw.close),
    changePct: toNullableNumber(raw.changePct),
    volLots: toNullableNumber(raw.volLots),
    volRatio: toNullableNumber(raw.volRatio),
    posPct: toNullableNumber(raw.posPct),
    instNetLots: toNullableNumber(raw.instNetLots),
    stopRef: toNullableNumber(raw.stopRef),
  };
}

function normalizeSettings(raw: Record<string, unknown> | undefined): SettingsData {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SETTINGS };
  return {
    recipientEmail: String(raw.recipientEmail ?? '').trim(),
    enableAlert: toBoolean(raw.enableAlert, DEFAULT_SETTINGS.enableAlert),
    minVolumeLots: toNumber(raw.minVolumeLots, DEFAULT_SETTINGS.minVolumeLots),
    volRatioMin: toNumber(raw.volRatioMin, DEFAULT_SETTINGS.volRatioMin),
    maxPosIn20d: toNumber(raw.maxPosIn20d, DEFAULT_SETTINGS.maxPosIn20d),
    minChangePct: toNumber(raw.minChangePct, DEFAULT_SETTINGS.minChangePct),
    maxChangePct: toNumber(raw.maxChangePct, DEFAULT_SETTINGS.maxChangePct),
  };
}

async function parseGasResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`伺服器回應錯誤 (${res.status})`);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('後端回傳格式無法解析為 JSON，請確認 GAS Web App 權限設定為「所有人」。');
  }
  if (json && typeof json === 'object' && 'error' in json && (json as { error?: unknown }).error) {
    throw new Error(String((json as { error: unknown }).error));
  }
  return json as T;
}

async function postGas(
  payload: Record<string, unknown>,
  timeoutMs = 30000
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    // 必須使用 text/plain;charset=utf-8 避開 Google Apps Script CORS Preflight
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal: controller.signal,
    });
    return await parseGasResponse<Record<string, unknown>>(res);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('連線逾時，請稍後再試');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

async function fetchGasGet(url: string, timeoutMs = 20000): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      cache: 'no-store',
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('連線逾時，請稍後再試');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchAllData(): Promise<AllDataResponse> {
  const separator = API_URL.includes('?') ? '&' : '?';
  const res = await fetchGasGet(`${API_URL}${separator}action=all&_t=${Date.now()}`);
  const raw = await parseGasResponse<Record<string, unknown>>(res);

  const rawWatchlist = Array.isArray(raw.watchlist) ? raw.watchlist : [];
  const rawCandidates = Array.isArray(raw.candidates) ? raw.candidates : [];
  const rawSettings =
    raw.settings && typeof raw.settings === 'object'
      ? (raw.settings as Record<string, unknown>)
      : undefined;

  return {
    watchlist: rawWatchlist
      .map((item) => normalizeWatchlistItem((item ?? {}) as Record<string, unknown>))
      .filter((item) => item.code !== ''),
    settings: normalizeSettings(rawSettings),
    candidates: rawCandidates
      .map((item) => normalizeCandidateItem((item ?? {}) as Record<string, unknown>))
      .filter((item) => item.code !== ''),
  };
}

export async function refreshWatchlistQuotes(): Promise<WatchlistItem[]> {
  const separator = API_URL.includes('?') ? '&' : '?';
  const res = await fetchGasGet(
    `${API_URL}${separator}action=watchlist&refresh=1&_t=${Date.now()}`
  );
  const raw = await parseGasResponse<unknown>(res);

  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.watchlist)) list = obj.watchlist;
    else if (Array.isArray(obj.data)) list = obj.data;
  }

  return list
    .map((item) => normalizeWatchlistItem((item ?? {}) as Record<string, unknown>))
    .filter((item) => item.code !== '');
}

export async function upsertStock(data: UpsertStockPayload): Promise<void> {
  const cleanData: Record<string, unknown> = {
    market: data.market,
    code: normalizeStockCode(data.code),
    name: data.name.trim(),
    entryPrice: data.entryPrice === '' ? '' : Number(data.entryPrice),
    takeProfitPrice: data.takeProfitPrice === '' ? '' : Number(data.takeProfitPrice),
    stopLossPrice: data.stopLossPrice === '' ? '' : Number(data.stopLossPrice),
    note: data.note.trim(),
  };

  if (data.invalidationPrice !== undefined) {
    cleanData.invalidationPrice =
      data.invalidationPrice === '' ? '' : Number(data.invalidationPrice);
  }

  await postGas({
    action: 'upsertStock',
    data: cleanData,
  });
}

export async function deleteStock(code: string): Promise<void> {
  const padded = normalizeStockCode(code);
  const unpadded = /^\d+$/.test(padded) ? String(Number(padded)) : padded;

  if (unpadded === padded) {
    await postGas({
      action: 'deleteStock',
      code: padded,
    });
    return;
  }

  // 若代號含有前導零（如 0050 vs 50），同時嘗試補零與未補零版本，避免試算表數字格式漏刪
  const targets = [padded, unpadded];
  let lastError: unknown = null;
  let succeeded = false;

  for (const targetCode of targets) {
    try {
      await postGas({
        action: 'deleteStock',
        code: targetCode,
        altCode: targetCode === padded ? unpadded : padded,
      });
      succeeded = true;
    } catch (err) {
      lastError = err;
    }
  }

  if (!succeeded && lastError) {
    throw lastError;
  }
}

export async function resetAlert(code: string): Promise<void> {
  await postGas({
    action: 'resetAlert',
    code: normalizeStockCode(code),
  });
}

export async function updateSettings(settings: SettingsData): Promise<void> {
  await postGas({
    action: 'updateSettings',
    settings,
  });
}

export interface RefreshFundamentalsResult {
  ok: boolean;
  watchlist: WatchlistItem[] | null;
}

export async function refreshFundamentals(): Promise<RefreshFundamentalsResult> {
  const raw = await postGas(
    {
      action: 'refreshFundamentals',
    },
    30000
  );

  if (raw.ok === false) {
    const message =
      typeof raw.error === 'string' && raw.error
        ? raw.error
        : typeof raw.message === 'string' && raw.message
          ? raw.message
          : '後端回應更新失敗';
    throw new Error(message);
  }

  const list = Array.isArray(raw.watchlist)
    ? raw.watchlist
        .map((item) => normalizeWatchlistItem((item ?? {}) as Record<string, unknown>))
        .filter((item) => item.code !== '')
    : null;

  return {
    ok: raw.ok === undefined ? true : Boolean(raw.ok),
    watchlist: list,
  };
}
