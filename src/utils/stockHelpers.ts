import type { MarketType, WatchlistItem } from '../types';

export function normalizeStockCode(raw: unknown): string {
  const cleaned = String(raw ?? '').trim().toUpperCase();
  if (!cleaned) return '';
  if (/^\d+$/.test(cleaned) && cleaned.length < 4) {
    return cleaned.padStart(4, '0');
  }
  return cleaned;
}

export function isIndexCode(code: string): boolean {
  const clean = normalizeStockCode(code);
  return (
    clean === 'IX0001' ||
    clean === 'IX0043' ||
    clean === 'TAIEX' ||
    clean === '^TWII' ||
    clean === '^TWOII'
  );
}

export function getIndexDisplayName(code: string): string | null {
  const clean = normalizeStockCode(code);
  if (clean === 'IX0001' || clean === 'TAIEX' || clean === '^TWII') return '加權指數';
  if (clean === 'IX0043' || clean === '^TWOII') return '櫃買指數';
  return null;
}

/**
 * 依台股跳動單位（Tick Size）四捨五入至最多小數點後兩位
 */
export function roundTwStockPrice(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  let tick = 0.01;
  if (price >= 1000) tick = 5;
  else if (price >= 500) tick = 1;
  else if (price >= 100) tick = 0.5;
  else if (price >= 50) tick = 0.1;
  else if (price >= 10) tick = 0.05;

  const rounded = Math.round(price / tick) * tick;
  return Number(rounded.toFixed(2));
}

export function getTradingViewSymbol(market: MarketType, code: string): string {
  const cleanCode = normalizeStockCode(code);
  if (cleanCode === 'IX0001' || cleanCode === 'TAIEX' || cleanCode === '^TWII') {
    return 'TWSE:TAIEX';
  }
  if (cleanCode === 'IX0043' || cleanCode === '^TWOII') {
    return 'TPEX:IX0043';
  }
  return market === 'OTC' ? `TPEX:${cleanCode}` : `TWSE:${cleanCode}`;
}

export interface PriceAlertBadge {
  type: 'stopLoss' | 'takeProfit' | 'entry';
  label: string;
  isTriggered: boolean;
}

const NEAR_THRESHOLD_RATIO = 0.015; // 1.5% 內視為接近目標價

export function evaluatePriceAlerts(item: WatchlistItem): PriceAlertBadge[] {
  const price = item.currentPrice;
  if (price === null || price <= 0) return [];

  const badges: PriceAlertBadge[] = [];

  if (item.stopLossPrice !== null && item.stopLossPrice > 0) {
    if (price <= item.stopLossPrice) {
      badges.push({ type: 'stopLoss', label: '觸及停損', isTriggered: true });
    } else if ((price - item.stopLossPrice) / item.stopLossPrice <= NEAR_THRESHOLD_RATIO) {
      badges.push({ type: 'stopLoss', label: '接近停損', isTriggered: false });
    }
  }

  if (item.takeProfitPrice !== null && item.takeProfitPrice > 0) {
    if (price >= item.takeProfitPrice) {
      badges.push({ type: 'takeProfit', label: '觸及停利', isTriggered: true });
    } else if ((item.takeProfitPrice - price) / item.takeProfitPrice <= NEAR_THRESHOLD_RATIO) {
      badges.push({ type: 'takeProfit', label: '接近停利', isTriggered: false });
    }
  }

  if (item.entryPrice !== null && item.entryPrice > 0) {
    if (price <= item.entryPrice) {
      badges.push({ type: 'entry', label: '觸及進場', isTriggered: true });
    } else if ((price - item.entryPrice) / item.entryPrice <= NEAR_THRESHOLD_RATIO) {
      badges.push({ type: 'entry', label: '接近進場', isTriggered: false });
    }
  }

  return badges;
}

export function formatPrice(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return value.toLocaleString('zh-TW', {
    minimumFractionDigits: value < 100 ? 2 : 1,
    maximumFractionDigits: 2,
  });
}

export function formatLots(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return Math.round(value).toLocaleString('zh-TW');
}

export function formatSignedLots(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const rounded = Math.round(value);
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded.toLocaleString('zh-TW')}`;
}

export function formatSignedPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

export function calcDistancePct(current: number | null, target: number | null): string | null {
  if (current === null || target === null || current <= 0 || target <= 0) return null;
  const pct = ((target - current) / current) * 100;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}%`;
}

/**
 * 判斷目前是否為台股盤中時段（台北時間 週一至週五 09:00–13:35）
 */
export function isTaiwanMarketOpen(now: Date = new Date()): boolean {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const weekday = parts.find((p) => p.type === 'weekday')?.value ?? '';
  if (weekday === 'Sat' || weekday === 'Sun') return false;

  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const minutesOfDay = (hour === 24 ? 0 : hour) * 60 + minute;

  return minutesOfDay >= 9 * 60 && minutesOfDay <= 13 * 60 + 35;
}

export function formatTaipeiTime(date: Date = new Date()): string {
  return date.toLocaleTimeString('zh-TW', {
    timeZone: 'Asia/Taipei',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}
