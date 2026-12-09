export type MarketType = 'TSE' | 'OTC';

export interface WatchlistItem {
  market: MarketType;
  code: string;
  name: string;
  currentPrice: number | null;
  change: number | null;
  changePct: number | null;
  intradayOpen?: number | null;
  intradayHigh?: number | null;
  intradayLow?: number | null;
  avgPrice?: number | null;
  intradayVolumeLots?: number | null;
  intradayTradeValue?: number | null;
  marginChangeLots?: number | null;
  entryPrice: number | null;
  takeProfitPrice: number | null;
  stopLossPrice: number | null;
  invalidationPrice: number | null;
  inst3dNetLots: number | null;
  instSummary: string;
  volumePriceTag: string;
  fundamentalLight: string;
  fundamentalNote: string;
  revenueYoY: number | null;
  pe: number | null;
  dividendYield: number | null;
  notifiedStatus: string;
  lastNotifiedAt: string;
  note: string;
}

export interface UpsertStockPayload {
  market: MarketType;
  code: string;
  name: string;
  entryPrice: number | '';
  takeProfitPrice: number | '';
  stopLossPrice: number | '';
  invalidationPrice?: number | '';
  note: string;
}

export interface SettingsData {
  recipientEmail: string;
  enableAlert: boolean;
  minVolumeLots: number;
  volRatioMin: number;
  maxPosIn20d: number;
  minChangePct: number;
  maxChangePct: number;
}

export interface CandidateItem {
  date: string;
  market: MarketType;
  code: string;
  name: string;
  close: number | null;
  changePct: number | null;
  volLots: number | null;
  volRatio: number | null;
  posPct: number | null;
  instNetLots: number | null;
  stopRef: number | null;
}

export interface AllDataResponse {
  watchlist: WatchlistItem[];
  settings: SettingsData;
  candidates: CandidateItem[];
}

export interface SelectedChartStock {
  market: MarketType;
  code: string;
  name: string;
}

export type TabKey = 'watchlist' | 'candidates' | 'daytrade' | 'settings';
