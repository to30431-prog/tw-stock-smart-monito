import type { CandlePoint } from '../api/klineApi';
import type { WatchlistItem } from '../types';
import { formatPrice } from './stockHelpers';

export type PassiveSignalLevel = 'ready' | 'watch' | 'invalid' | 'waiting';

export interface VolumePriceInfo {
  label: string;
  tone: 'positive' | 'neutral' | 'warning';
  isHeavyBlack: boolean;
}

export interface PassiveEntryEvaluation {
  level: PassiveSignalLevel;
  badgeText: string;
  reason: string;
  volumePrice: VolumePriceInfo | null;
}

function calcMA(candles: CandlePoint[], period: number, offsetFromEnd = 0): number | null {
  const end = candles.length - offsetFromEnd;
  const start = end - period;
  if (start < 0 || end <= 0) return null;
  let sum = 0;
  for (let i = start; i < end; i += 1) {
    sum += candles[i].close;
  }
  return sum / period;
}

export function detectVolumePriceStatus(
  candles: CandlePoint[] | undefined,
  backendTag?: string
): VolumePriceInfo | null {
  if (backendTag) {
    const isWarn = /爆量|長黑|轉弱|倒貨|破線/.test(backendTag);
    const isPos = /止穩|承接|轉強|突破|縮量/.test(backendTag);
    return {
      label: backendTag,
      tone: isWarn ? 'warning' : isPos ? 'positive' : 'neutral',
      isHeavyBlack: /爆量長黑/.test(backendTag),
    };
  }

  if (!candles || candles.length < 6) return null;

  const latest = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const recent5 = candles.slice(-6, -1);
  const avgVol5 = recent5.reduce((acc, c) => acc + c.volume, 0) / recent5.length;

  const changePct = prev.close > 0 ? ((latest.close - prev.close) / prev.close) * 100 : 0;
  const body = Math.abs(latest.close - latest.open);
  const lowerShadow = Math.min(latest.open, latest.close) - latest.low;
  const volRatio = avgVol5 > 0 ? latest.volume / avgVol5 : 1;

  // 1. 爆量長黑注意
  if (latest.close < latest.open && (changePct <= -2.8 || body / latest.open >= 0.028) && volRatio >= 1.45) {
    return { label: '爆量長黑注意', tone: 'warning', isHeavyBlack: true };
  }

  // 2. 下影線承接
  if (lowerShadow > 0 && lowerShadow >= Math.max(body * 1.4, latest.close * 0.015)) {
    return { label: '下影線承接', tone: 'positive', isHeavyBlack: false };
  }

  // 3. 帶量轉強
  if (latest.close > latest.open && changePct >= 1.5 && volRatio >= 1.3) {
    return { label: '帶量轉強', tone: 'positive', isHeavyBlack: false };
  }

  // 4. 量縮止穩
  if (volRatio <= 0.85 && Math.abs(changePct) <= 2.2) {
    return { label: '量縮止穩', tone: 'positive', isHeavyBlack: false };
  }

  return { label: '量價中性', tone: 'neutral', isHeavyBlack: false };
}

export function evaluatePassiveEntrySignal(
  item: WatchlistItem,
  candles?: CandlePoint[]
): PassiveEntryEvaluation {
  const price =
    item.currentPrice ?? (candles && candles.length > 0 ? candles[candles.length - 1].close : null);
  const volumePrice = detectVolumePriceStatus(candles, item.volumePriceTag);

  const ma20 = candles ? calcMA(candles, 20, 0) : null;
  const ma20Prev = candles ? calcMA(candles, 20, 5) : null;
  const ma60 = candles ? calcMA(candles, 60, 0) : null;
  const ma20SlopingDown = ma20 !== null && ma20Prev !== null && ma20 < ma20Prev * 0.995;

  const low60 =
    candles && candles.length >= 20
      ? Math.min(...candles.slice(-Math.min(60, candles.length)).map((c) => c.low))
      : null;

  // 🔴 1. 條件失效檢查
  if (price !== null && price > 0) {
    if (item.invalidationPrice !== null && item.invalidationPrice > 0 && price <= item.invalidationPrice) {
      return {
        level: 'invalid',
        badgeText: '🔴 條件失效',
        reason: `現價 ${formatPrice(price)} 已跌破失效防守價 ${formatPrice(item.invalidationPrice)}，進場條件失效。`,
        volumePrice,
      };
    }

    if (item.stopLossPrice !== null && item.stopLossPrice > 0 && price <= item.stopLossPrice) {
      return {
        level: 'invalid',
        badgeText: '🔴 條件失效',
        reason: `現價已跌破停損防守價 ${formatPrice(item.stopLossPrice)}，結構走弱請勿承接。`,
        volumePrice,
      };
    }

    if (low60 !== null && price < low60 * 0.99 && ma20SlopingDown) {
      return {
        level: 'invalid',
        badgeText: '🔴 條件失效',
        reason: `股價跌破近 60 日低點 ${formatPrice(low60)} 且月線下彎，趨勢明顯轉弱。`,
        volumePrice,
      };
    }
  }

  // 🔵 若尚未設定進場價或無現價
  if (price === null || price <= 0 || item.entryPrice === null || item.entryPrice <= 0) {
    return {
      level: 'waiting',
      badgeText: '🔵 埋伏等待',
      reason:
        item.entryPrice === null
          ? '尚未設定進場目標價，可點「編輯價位」使用智能建議入場價規劃。'
          : '尚無即時報價，等待資料同步後評估進場條件。',
      volumePrice,
    };
  }

  const distRatio = (price - item.entryPrice) / item.entryPrice;
  const isAtOrNearEntry = price <= item.entryPrice || Math.abs(distRatio) <= 0.015;

  if (isAtOrNearEntry) {
    // 檢查是否有觀望警訊：爆量長黑 / 均線偏弱下彎 / 法人重砍
    const isHeavyBlack = volumePrice?.isHeavyBlack ?? false;
    const isInstHeavySell =
      (item.inst3dNetLots !== null && item.inst3dNetLots <= -1000) ||
      /連賣|倒貨|大賣/.test(item.instSummary);
    const isTrendWeak =
      ma20SlopingDown &&
      ma20 !== null &&
      price < ma20 * 0.97 &&
      (ma60 === null || price < ma60);

    if (isHeavyBlack) {
      return {
        level: 'watch',
        badgeText: '🟡 價到觀望',
        reason: '價格已進入進場區，但出現爆量長黑 K，建議觀望止穩再進場。',
        volumePrice,
      };
    }

    if (isInstHeavySell) {
      return {
        level: 'watch',
        badgeText: '🟡 價到觀望',
        reason: '價格已到目標區，但近期法人賣超偏重，宜觀察買盤承接力道。',
        volumePrice,
      };
    }

    if (isTrendWeak) {
      return {
        level: 'watch',
        badgeText: '🟡 價到觀望',
        reason: '價格已到進場價，但月線下彎且均線排列偏弱，建議等止跌訊號。',
        volumePrice,
      };
    }

    return {
      level: 'ready',
      badgeText: '🟢 可進場',
      reason: `現價 ${formatPrice(price)} 已進入目標進場區（${formatPrice(item.entryPrice)}），量價與支撐結構正常，可依紀律分批佈局。`,
      volumePrice,
    };
  }

  // 🔵 尚未接近進場價
  const gapPct = (distRatio * 100).toFixed(1);
  return {
    level: 'waiting',
    badgeText: '🔵 埋伏等待',
    reason: `現價仍高於進場目標價 +${gapPct}%，耐心等待回測不追高。`,
    volumePrice,
  };
}
