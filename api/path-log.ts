/**
 * 路徑結果雲端記錄 API（2026-12-28 使用者同意雲端上傳）
 *
 * 背景：劇本 C/D/R 觸發後 20 分鐘路徑結果原本只存使用者手機 localStorage，
 * 助理讀不到，累積 21 筆樣本有 20 筆「路徑無法判定」、勝率算不出來。
 * App 觸發與路徑結果經此端點上傳雲端共用空間，收盤檢討可直接讀回判定勝負。
 *
 * 儲存：superjsonblob 匿名公開 JSON（免帳號、免金鑰、有版本歷史可回復）。
 * 現有基礎設施盤點：Vercel serverless 無持久儲存、repo 無 KV/Firebase 設定、
 * GAS 後端程式不在 repo 無法加 action，故選此方案。只存公開行情與 App 訊號，
 * 絕不含帳號、持股、實際交易。已知限制：知道儲存網址者可讀寫（公開-by-URL），
 * 故此端點做欄位白名單與格式驗證；每日收盤檢討讀回後歸檔進公式實驗室，
 * 即使雲端被竄改/清空，已歸檔樣本不受影響，手機 localStorage 仍是原始備份。
 *
 * 讀取：GET /api/path-log -> { status:'ok', count, records:[...] }
 * 上傳：POST /api/path-log（單筆 JSON，以 id 去重合併，路徑結果補傳覆蓋同 id）
 * 清除測試：DELETE /api/path-log?id=<id>（僅限 isTest=true 的紀錄）
 */

declare const process: {
  env: Record<string, string | undefined>;
};

interface VercelRequest {
  method?: string;
  query: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface VercelResponse {
  status: (code: number) => VercelResponse;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
}

const BLOB_URL =
  process.env.PATH_LOG_BLOB_URL ||
  'https://superjsonblob.com/api/jsonBlob/f6807eb5-eac9-400d-9ffc-0567510d76f3';

const MAX_RECORDS = 1000;

const STRING_FIELDS = [
  'id', 'dateKey', 'recordedAt', 'code', 'name', 'scenarioId', 'scenarioName',
  'scenarioSubtype', 'marketStatus', 'pathOutcome', 'pathOutcomeAt',
  'winRateGrade', 'sectorFlowTag', 'newsSentimentTag',
] as const;

const NUMBER_FIELDS = [
  'entryLow', 'entryHigh', 'stopLoss', 'takeProfit', 'totalScore', 'marketChangePct',
  'triggerPrice', 'triggeredAtMs', 'biasPct', 'estVolRatio', 'earlyVolRatioPct',
  'prevDayChangePct', 'openVsPrevClosePct', 'triggerChangePct', 'vwapAtTrigger',
  'intradayAmpPct', 'stopLossDistPct', 'preScore', 'candidateRank',
  'elapsedMinutesAtTrigger', 'pathOutcomeMinutes', 'pathOutcomePrice', 'pathNetPnlPct',
  'pathHigh20m', 'pathLow20m', 'pathMaxFavorablePct', 'pathMaxAdversePct',
  'winRateScore', 'scoreVolRatio', 'scoreEarlyVol', 'scoreBias', 'scoreSectorFlow',
  'scoreOpen', 'scoreTriggerTime', 'dayTradingRatioPct',
] as const;

const BOOLEAN_FIELDS = [
  'isEtf', 'nearVwapWatch', 'tailwindCandidate', 'quoteApproxVwap', 'pathComplete', 'isTest',
] as const;

type PathLogRecord = Record<string, string | number | boolean | null>;

interface BlobShape {
  app: string;
  version: number;
  records: PathLogRecord[];
}

function sanitizeRecord(raw: unknown): PathLogRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const id = typeof src.id === 'string' ? src.id.slice(0, 80) : '';
  const dateKey = typeof src.dateKey === 'string' ? src.dateKey : '';
  const code = typeof src.code === 'string' ? src.code : '';
  const scenarioId = typeof src.scenarioId === 'string' ? src.scenarioId : '';
  if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  if (!/^[0-9A-Za-z]{4,6}$/.test(code)) return null;
  if (!['A', 'B', 'C', 'D', 'R', 'N', 'V'].includes(scenarioId)) return null;

  const out: PathLogRecord = {};
  for (const field of STRING_FIELDS) {
    const v = src[field];
    out[field] = typeof v === 'string' ? v.slice(0, 120) : null;
  }
  for (const field of NUMBER_FIELDS) {
    const v = src[field];
    out[field] = typeof v === 'number' && Number.isFinite(v) ? v : null;
  }
  for (const field of BOOLEAN_FIELDS) {
    out[field] = src[field] === true;
  }
  out.id = id;
  out.dateKey = dateKey;
  out.code = code;
  out.scenarioId = scenarioId;
  return out;
}

async function readBlob(): Promise<BlobShape> {
  const res = await fetch(BLOB_URL, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`cloud read failed: HTTP ${res.status}`);
  const data = (await res.json()) as Partial<BlobShape>;
  return {
    app: 'tw-stock-sniper-path-log',
    version: 1,
    records: Array.isArray(data.records) ? (data.records as PathLogRecord[]) : [],
  };
}

async function writeBlob(shape: BlobShape): Promise<void> {
  const res = await fetch(BLOB_URL, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(shape),
  });
  if (!res.ok) throw new Error(`cloud write failed: HTTP ${res.status}`);
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') {
      const blob = await readBlob();
      res.status(200).json({ status: 'ok', count: blob.records.length, records: blob.records });
      return;
    }

    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      const record = sanitizeRecord(body);
      if (!record) {
        res.status(400).json({ status: 'error', message: 'invalid record' });
        return;
      }
      const blob = await readBlob();
      const idx = blob.records.findIndex((r) => r.id === record.id);
      if (idx >= 0) {
        // 路徑結果補傳：同 id 覆蓋，但已完成的結果不被 pending 覆蓋回去
        const prev = blob.records[idx];
        if (prev.pathComplete === true && record.pathComplete !== true) {
          res.status(200).json({ status: 'ok', deduped: true, count: blob.records.length });
          return;
        }
        blob.records[idx] = record;
      } else {
        blob.records.push(record);
      }
      blob.records = blob.records.slice(-MAX_RECORDS);
      await writeBlob(blob);
      res.status(200).json({ status: 'ok', count: blob.records.length });
      return;
    }

    if (req.method === 'DELETE') {
      const id = typeof req.query.id === 'string' ? req.query.id : '';
      const blob = await readBlob();
      const target = blob.records.find((r) => r.id === id);
      if (!target || target.isTest !== true) {
        res.status(403).json({ status: 'error', message: 'only test records can be deleted' });
        return;
      }
      blob.records = blob.records.filter((r) => r.id !== id);
      await writeBlob(blob);
      res.status(200).json({ status: 'ok', count: blob.records.length });
      return;
    }

    res.status(405).json({ status: 'error', message: 'method not allowed' });
  } catch (err) {
    res.status(502).json({
      status: 'error',
      message: err instanceof Error ? err.message : 'path-log upstream error',
    });
  }
}
