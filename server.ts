import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Выделенный HTTPS-агент со строгой проверкой TLS (rejectUnauthorized: true)
// и встроенным корневым/промежуточным сертификатом НУЦ Минцифры РФ (Russian Trusted CA)
const buildTInvestAgent = (): https.Agent => {
  const caCerts: string[] = [...tls.rootCertificates];
  const bundledCaPath = path.resolve(__dirname, 'certs', 'russian_trusted_ca.pem');
  if (fs.existsSync(bundledCaPath)) {
    const pemContent = fs.readFileSync(bundledCaPath, 'utf8');
    if (pemContent.includes('BEGIN CERTIFICATE')) {
      caCerts.push(pemContent);
    }
  }
  const extraCaPath = (process.env.NODE_EXTRA_CA_CERTS ?? '').trim();
  if (extraCaPath && fs.existsSync(extraCaPath)) {
    const extraContent = fs.readFileSync(extraCaPath, 'utf8');
    if (extraContent.includes('BEGIN CERTIFICATE')) {
      caCerts.push(extraContent);
    }
  }
  return new https.Agent({
    ca: caCerts,
    rejectUnauthorized: true,
    keepAlive: true,
  });
};

const tInvestAgent = buildTInvestAgent();

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Фиксированный allowlist официальных адресов REST API v2 Т-Инвестиции
const T_INVEST_PROD_BASE = 'https://invest-public-api.tbank.ru/rest';
const T_INVEST_SANDBOX_BASE = 'https://sandbox-invest-public-api.tbank.ru/rest';

const getBaseUrl = (): string => {
  return process.env.T_INVEST_API_SANDBOX === 'true'
    ? T_INVEST_SANDBOX_BASE
    : T_INVEST_PROD_BASE;
};

const getToken = (): string => {
  return (process.env.T_INVEST_API_TOKEN ?? '').trim();
};

interface Quotation {
  units?: string | number;
  nano?: number;
}

interface NormalizedInstrument {
  uid: string;
  figi: string;
  ticker: string;
  name: string;
  type: 'share' | 'future';
  currency: string;
  lot: number;
  classCode: string;
  exchange: string;
  expirationDate?: string;
  basicAsset?: string;
}

interface NormalizedCandle {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface IntervalConfig {
  maxChunkMs: number;
  maxChunks: number;
  isIntraday: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const INTERVAL_MAP: Record<string, IntervalConfig> = {
  CANDLE_INTERVAL_1_MIN: { maxChunkMs: DAY_MS, maxChunks: 31, isIntraday: true },
  CANDLE_INTERVAL_5_MIN: { maxChunkMs: 6.9 * DAY_MS, maxChunks: 26, isIntraday: true },
  CANDLE_INTERVAL_15_MIN: { maxChunkMs: 20 * DAY_MS, maxChunks: 24, isIntraday: true },
  CANDLE_INTERVAL_30_MIN: { maxChunkMs: 20 * DAY_MS, maxChunks: 24, isIntraday: true },
  CANDLE_INTERVAL_HOUR: { maxChunkMs: 85 * DAY_MS, maxChunks: 24, isIntraday: true },
  CANDLE_INTERVAL_2_HOUR: { maxChunkMs: 85 * DAY_MS, maxChunks: 24, isIntraday: true },
  CANDLE_INTERVAL_4_HOUR: { maxChunkMs: 85 * DAY_MS, maxChunks: 24, isIntraday: true },
  CANDLE_INTERVAL_DAY: { maxChunkMs: 5 * 365 * DAY_MS, maxChunks: 4, isIntraday: false },
  CANDLE_INTERVAL_WEEK: { maxChunkMs: 5 * 365 * DAY_MS, maxChunks: 4, isIntraday: false },
  CANDLE_INTERVAL_MONTH: { maxChunkMs: 9 * 365 * DAY_MS, maxChunks: 3, isIntraday: false },
};

const POPULAR_SHARES = new Set([
  'SBER',
  'SBERP',
  'GAZP',
  'LKOH',
  'YDEX',
  'NVTK',
  'ROSN',
  'GMKN',
  'T',
  'PLZL',
  'TATN',
  'VTBR',
  'ALRS',
  'MGNT',
  'SNGSP',
  'SNGS',
  'CHMF',
  'OZON',
  'MOEX',
  'MTSS',
  'IRAO',
  'PHOR',
  'AFLT',
  'RUAL',
  'NLMK',
  'PIKK',
  'RTKM',
  'AFKS',
  'HEAD',
  'SVCB',
]);

const POPULAR_FUTURE_PREFIXES = [
  'IMOEXF',
  'CNYRUBF',
  'USDRUBF',
  'EURRUBF',
  'GLDRUBF',
  'Si',
  'RI',
  'MX',
  'CNY',
  'CR',
  'BR',
  'GD',
  'NG',
  'SV',
  'SR',
  'GZ',
  'LK',
  'VB',
  'YD',
  'TN',
];

const parseQuotation = (q?: Quotation): number => {
  if (!q) return 0;
  const units = Number(q.units ?? 0);
  const nano = Number(q.nano ?? 0);
  if (!Number.isFinite(units) || !Number.isFinite(nano)) return 0;
  return units + nano / 1e9;
};

class TInvestError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const SSL_ERROR_CODES = new Set([
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_UNTRUSTED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'CERT_HAS_EXPIRED',
]);

function postJsonWithAgent(
  urlStr: string,
  payload: string,
  token: string,
  timeoutMs: number
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const req = https.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        agent: tInvestAgent,
        timeout: timeoutMs,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          Authorization: `Bearer ${token}`,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );

    req.on('timeout', () => {
      const err = new Error('Request timed out') as Error & { code?: string };
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function callTInvest<T>(servicePath: string, body: Record<string, unknown>, retry = 0): Promise<T> {
  const token = getToken();
  if (!token) {
    throw new TInvestError(
      'Серверный токен T_INVEST_API_TOKEN не задан. Добавьте его в Secrets или .env (локально) либо загрузите CSV-файл.',
      401,
      'TOKEN_MISSING'
    );
  }

  const url = `${getBaseUrl()}/${servicePath}`;
  const payload = JSON.stringify(body);
  let response: { status: number; text: string };
  try {
    response = await postJsonWithAgent(url, payload, token, 20000);
  } catch (rawErr) {
    const err = rawErr as Error & { code?: string; cause?: { code?: string; message?: string } };
    const code = err?.code ?? err?.cause?.code ?? err?.name ?? 'NETWORK_ERROR';
    const detail = err?.cause?.message ?? err?.message ?? '';
    console.error(`[T-Invest] ${servicePath} network error: ${code}${detail ? ` (${detail})` : ''}`);

    if (SSL_ERROR_CODES.has(code)) {
      throw new TInvestError(
        `Ошибка SSL-сертификата (${code}): проверьте наличие файла certs/russian_trusted_ca.pem или задайте NODE_EXTRA_CA_CERTS.`,
        502,
        'SSL_ERROR'
      );
    }
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
      throw new TInvestError(
        'Не удалось найти сервер invest-public-api.tbank.ru (DNS). Проверьте интернет или настройки VPN.',
        502,
        'DNS_ERROR'
      );
    }
    if (code === 'TimeoutError' || code === 'AbortError' || code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') {
      throw new TInvestError(
        'Превышено время ожидания ответа от invest-public-api.tbank.ru. Если включён зарубежный VPN, попробуйте отключить его.',
        504,
        'TIMEOUT'
      );
    }
    if (code === 'ECONNREFUSED' || code === 'ECONNRESET') {
      throw new TInvestError(
        `Соединение с invest-public-api.tbank.ru сброшено (${code}). Проверьте VPN, прокси или антивирус.`,
        502,
        'CONN_RESET'
      );
    }
    throw new TInvestError(
      `Сетевая ошибка при обращении к API Т-Инвестиции (${code}). Подробности в окне терминала.`,
      502,
      'NETWORK_ERROR'
    );
  }

  if (response.status === 429 && retry < 2) {
    await sleep(600 * (retry + 1));
    return callTInvest<T>(servicePath, body, retry + 1);
  }

  if (response.status < 200 || response.status >= 300) {
    let detail = '';
    if (response.text) {
      try {
        const errJson = JSON.parse(response.text) as { message?: string; description?: string };
        detail = errJson.message || errJson.description || '';
      } catch {
        detail = response.text.slice(0, 180).replace(/<[^>]*>/g, ' ').trim();
      }
    }

    console.error(`[T-Invest] ${servicePath} HTTP ${response.status}${detail ? `: ${detail}` : ''}`);

    if (response.status === 401 || response.status === 403) {
      throw new TInvestError(
        'Токен Т-Инвестиции отклонён или не имеет прав чтения. Проверьте значение T_INVEST_API_TOKEN (без лишних кавычек и пробелов).',
        401,
        'TOKEN_INVALID'
      );
    }
    if (response.status === 429) {
      throw new TInvestError(
        'Превышен лимит запросов к API Т-Инвестиции. Подождите несколько секунд и повторите.',
        429,
        'RATE_LIMIT'
      );
    }
    throw new TInvestError(
      detail ? `Ошибка API Т-Инвестиции (${response.status}): ${detail}` : `Ошибка API Т-Инвестиции (код ${response.status}).`,
      502,
      'UPSTREAM_ERROR'
    );
  }

  return JSON.parse(response.text) as T;
}

// Раздельный кэш справочников акций и фьючерсов (TTL 10 минут)
let sharesCache: { data: NormalizedInstrument[]; expiresAt: number } | null = null;
let futuresCache: { data: NormalizedInstrument[]; expiresAt: number } | null = null;

// LRU-кэш свечей (TTL 5 минут, макс 40 записей)
const candlesCache = new Map<string, { data: NormalizedCandle[]; expiresAt: number }>();

function setCachedCandles(key: string, data: NormalizedCandle[]) {
  if (candlesCache.size >= 40) {
    const oldestKey = candlesCache.keys().next().value;
    if (oldestKey) candlesCache.delete(oldestKey);
  }
  candlesCache.set(key, { data, expiresAt: Date.now() + 5 * 60 * 1000 });
}

interface RawShare {
  uid?: string;
  figi?: string;
  ticker?: string;
  name?: string;
  currency?: string;
  lot?: number;
  classCode?: string;
  exchange?: string;
  apiTradeAvailableFlag?: boolean;
}

interface RawFuture {
  uid?: string;
  figi?: string;
  ticker?: string;
  name?: string;
  currency?: string;
  lot?: number;
  classCode?: string;
  exchange?: string;
  expirationDate?: string;
  basicAsset?: string;
  apiTradeAvailableFlag?: boolean;
}

async function loadShares(): Promise<NormalizedInstrument[]> {
  if (sharesCache && Date.now() < sharesCache.expiresAt) return sharesCache.data;
  const sharesRes = await callTInvest<{ instruments?: RawShare[] }>(
    'tinkoff.public.invest.api.contract.v1.InstrumentsService/Shares',
    { instrumentStatus: 'INSTRUMENT_STATUS_BASE' }
  );
  const shares: NormalizedInstrument[] = (sharesRes.instruments ?? [])
    .filter((s) => s.uid && s.ticker && (s.currency?.toLowerCase() === 'rub' || s.classCode === 'TQBR'))
    .map((s) => ({
      uid: s.uid!,
      figi: s.figi ?? s.uid!,
      ticker: s.ticker!,
      name: s.name ?? s.ticker!,
      type: 'share' as const,
      currency: (s.currency ?? 'rub').toUpperCase(),
      lot: Number(s.lot ?? 1),
      classCode: s.classCode ?? 'TQBR',
      exchange: s.exchange ?? 'MOEX',
    }));

  shares.sort((a, b) => {
    const aPop = POPULAR_SHARES.has(a.ticker) ? 0 : 1;
    const bPop = POPULAR_SHARES.has(b.ticker) ? 0 : 1;
    if (aPop !== bPop) return aPop - bPop;
    return a.ticker.localeCompare(b.ticker, 'ru');
  });

  sharesCache = { data: shares, expiresAt: Date.now() + 10 * 60 * 1000 };
  return shares;
}

async function loadFutures(): Promise<NormalizedInstrument[]> {
  if (futuresCache && Date.now() < futuresCache.expiresAt) return futuresCache.data;
  const futuresRes = await callTInvest<{ instruments?: RawFuture[] }>(
    'tinkoff.public.invest.api.contract.v1.InstrumentsService/Futures',
    { instrumentStatus: 'INSTRUMENT_STATUS_BASE' }
  );
  const futures: NormalizedInstrument[] = (futuresRes.instruments ?? [])
    .filter((f) => f.uid && f.ticker)
    .map((f) => ({
      uid: f.uid!,
      figi: f.figi ?? f.uid!,
      ticker: f.ticker!,
      name: f.name ?? f.ticker!,
      type: 'future' as const,
      currency: (f.currency ?? 'rub').toUpperCase(),
      lot: Number(f.lot ?? 1),
      classCode: f.classCode ?? 'SPBFUT',
      exchange: f.exchange ?? 'FORTS',
      expirationDate: f.expirationDate,
      basicAsset: f.basicAsset,
    }));

  const rankFuture = (t: string): number => {
    const idx = POPULAR_FUTURE_PREFIXES.findIndex((p) => t === p || t.startsWith(p));
    return idx === -1 ? 999 : idx;
  };
  futures.sort((a, b) => {
    const ra = rankFuture(a.ticker);
    const rb = rankFuture(b.ticker);
    if (ra !== rb) return ra - rb;
    const ea = a.expirationDate ? Date.parse(a.expirationDate) : Number.MAX_SAFE_INTEGER;
    const eb = b.expirationDate ? Date.parse(b.expirationDate) : Number.MAX_SAFE_INTEGER;
    return ea - eb;
  });

  futuresCache = { data: futures, expiresAt: Date.now() + 10 * 60 * 1000 };
  return futures;
}

const app = express();
app.use(express.json({ limit: '256kb' }));
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    configured: Boolean(getToken()),
    sandbox: process.env.T_INVEST_API_SANDBOX === 'true',
  });
});

app.get('/api/instruments', async (req: Request, res: Response) => {
  try {
    const rawType = typeof req.query.type === 'string' ? req.query.type : 'all';
    const typeFilter = rawType === 'share' || rawType === 'future' ? rawType : 'all';
    const query = (typeof req.query.q === 'string' ? req.query.q : '').trim().slice(0, 40).toLowerCase();

    let pool: NormalizedInstrument[] = [];
    if (typeFilter === 'share') {
      pool = await loadShares();
    } else if (typeFilter === 'future') {
      pool = await loadFutures();
    } else {
      const [shares, futures] = await Promise.all([loadShares(), loadFutures()]);
      pool = [...shares, ...futures];
    }

    if (query) {
      pool = pool.filter(
        (item) =>
          item.ticker.toLowerCase().includes(query) ||
          item.name.toLowerCase().includes(query) ||
          (item.basicAsset?.toLowerCase().includes(query) ?? false)
      );
      pool.sort((a, b) => {
        const aExact = a.ticker.toLowerCase() === query ? 0 : a.ticker.toLowerCase().startsWith(query) ? 1 : 2;
        const bExact = b.ticker.toLowerCase() === query ? 0 : b.ticker.toLowerCase().startsWith(query) ? 1 : 2;
        if (aExact !== bExact) return aExact - bExact;
        return a.ticker.localeCompare(b.ticker, 'ru');
      });
    }

    res.json({ instruments: pool.slice(0, 60), total: pool.length });
  } catch (err) {
    if (err instanceof TInvestError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: 'Не удалось загрузить список инструментов Т-Инвестиции.', code: 'UNKNOWN' });
  }
});

interface RawCandle {
  open?: Quotation;
  high?: Quotation;
  low?: Quotation;
  close?: Quotation;
  volume?: string | number;
  time?: string;
  isComplete?: boolean;
}

app.post('/api/candles', async (req: Request, res: Response) => {
  try {
    const body = req.body as {
      instrumentId?: unknown;
      interval?: unknown;
      from?: unknown;
      to?: unknown;
    };

    const instrumentId = typeof body.instrumentId === 'string' ? body.instrumentId.trim() : '';
    const interval = typeof body.interval === 'string' ? body.interval.trim() : '';
    const fromRaw = typeof body.from === 'string' ? body.from : '';
    const toRaw = typeof body.to === 'string' ? body.to : '';

    if (!/^[A-Za-z0-9_-]{4,64}$/.test(instrumentId)) {
      res.status(400).json({ error: 'Некорректный идентификатор инструмента.', code: 'BAD_REQUEST' });
      return;
    }

    const intervalCfg = INTERVAL_MAP[interval];
    if (!intervalCfg) {
      res.status(400).json({ error: 'Неподдерживаемый таймфрейм.', code: 'BAD_REQUEST' });
      return;
    }

    const fromMs = Date.parse(fromRaw);
    const toMs = Date.parse(toRaw);
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs >= toMs) {
      res.status(400).json({ error: 'Некорректный диапазон дат (from/to).', code: 'BAD_REQUEST' });
      return;
    }

    const nowMs = Date.now();
    const clampedToMs = Math.min(toMs, nowMs);
    const maxSpanMs = intervalCfg.maxChunkMs * intervalCfg.maxChunks;
    const clampedFromMs = Math.max(fromMs, clampedToMs - maxSpanMs);

    const cacheKey = `${instrumentId}|${interval}|${Math.floor(clampedFromMs / 60000)}|${Math.floor(clampedToMs / 60000)}`;
    const cached = candlesCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      res.json({
        candles: cached.data,
        truncated: clampedFromMs > fromMs,
        from: new Date(clampedFromMs).toISOString(),
        to: new Date(clampedToMs).toISOString(),
      });
      return;
    }

    // Разбиваем диапазон на допустимые для GetCandles отрезки
    const chunks: Array<{ from: string; to: string }> = [];
    let cursor = clampedFromMs;
    while (cursor < clampedToMs && chunks.length < intervalCfg.maxChunks) {
      const next = Math.min(cursor + intervalCfg.maxChunkMs, clampedToMs);
      chunks.push({
        from: new Date(cursor).toISOString(),
        to: new Date(next).toISOString(),
      });
      cursor = next;
    }

    const candleMap = new Map<string, NormalizedCandle>();

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const data = await callTInvest<{ candles?: RawCandle[] }>(
        'tinkoff.public.invest.api.contract.v1.MarketDataService/GetCandles',
        {
          instrumentId,
          from: chunk.from,
          to: chunk.to,
          interval,
        }
      );

      for (const c of data.candles ?? []) {
        if (!c.time) continue;
        const open = parseQuotation(c.open);
        const high = parseQuotation(c.high);
        const low = parseQuotation(c.low);
        const close = parseQuotation(c.close);
        const volume = Number(c.volume ?? 0);
        if (open <= 0 || high <= 0 || low <= 0 || close <= 0) continue;
        candleMap.set(c.time, {
          time: c.time,
          open,
          high,
          low,
          close,
          volume: Number.isFinite(volume) ? volume : 0,
        });
      }

      if (i < chunks.length - 1) {
        await sleep(60);
      }
    }

    const candles = Array.from(candleMap.values()).sort(
      (a, b) => Date.parse(a.time) - Date.parse(b.time)
    );

    setCachedCandles(cacheKey, candles);

    res.json({
      candles,
      truncated: clampedFromMs > fromMs,
      from: new Date(clampedFromMs).toISOString(),
      to: new Date(clampedToMs).toISOString(),
    });
  } catch (err) {
    if (err instanceof TInvestError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: 'Не удалось загрузить исторические свечи.', code: 'UNKNOWN' });
  }
});

interface RawAllFuture extends RawFuture {
  basicAssetSize?: Quotation;
  firstTradeDate?: string;
}

interface IndexedFuture extends NormalizedInstrument {
  basicAssetSizeNum: number;
  expirationMs: number;
  isPerpetual: boolean;
}

let allFuturesCache: { data: IndexedFuture[]; expiresAt: number } | null = null;
const continuousCache = new Map<string, { data: unknown; expiresAt: number }>();

async function loadAllFuturesIncludingExpired(): Promise<IndexedFuture[]> {
  if (allFuturesCache && Date.now() < allFuturesCache.expiresAt) {
    return allFuturesCache.data;
  }

  const res = await callTInvest<{ instruments?: RawAllFuture[] }>(
    'tinkoff.public.invest.api.contract.v1.InstrumentsService/Futures',
    { instrumentStatus: 'INSTRUMENT_STATUS_ALL' }
  );

  const items: IndexedFuture[] = [];
  for (const f of res.instruments ?? []) {
    if (!f.uid || !f.ticker) continue;
    const expMs = f.expirationDate ? Date.parse(f.expirationDate) : 0;
    const isPerpetual = !expMs || expMs > Date.now() + 5 * 365 * DAY_MS || /(RUBF|MOEXF)$/i.test(f.ticker);
    items.push({
      uid: f.uid,
      figi: f.figi ?? f.uid,
      ticker: f.ticker,
      name: f.name ?? f.ticker,
      type: 'future',
      currency: (f.currency ?? 'rub').toUpperCase(),
      lot: Number(f.lot ?? 1),
      classCode: f.classCode ?? 'SPBFUT',
      exchange: f.exchange ?? 'FORTS',
      expirationDate: f.expirationDate,
      basicAsset: f.basicAsset ?? '',
      basicAssetSizeNum: parseQuotation(f.basicAssetSize),
      expirationMs: Number.isFinite(expMs) ? expMs : 0,
      isPerpetual,
    });
  }

  allFuturesCache = { data: items, expiresAt: Date.now() + 15 * 60 * 1000 };
  return items;
}

function tickerRootPrefix(ticker: string): string {
  // У квартальных/месячных фьючерсов MOEX суффикс вида H6, M5, U4, Z3 (буква месяца + цифра года)
  const m = ticker.match(/^([A-Za-z]+?)[FGHJKMNQUVXZ]\d$/);
  return m ? m[1] : ticker;
}

app.post('/api/futures/continuous', async (req: Request, res: Response) => {
  try {
    const body = req.body as {
      instrumentId?: unknown;
      from?: unknown;
      to?: unknown;
    };

    const instrumentId = typeof body.instrumentId === 'string' ? body.instrumentId.trim() : '';
    const fromRaw = typeof body.from === 'string' ? body.from : '';
    const toRaw = typeof body.to === 'string' ? body.to : '';

    if (!/^[A-Za-z0-9_-]{4,64}$/.test(instrumentId)) {
      res.status(400).json({ error: 'Некорректный идентификатор фьючерса.', code: 'BAD_REQUEST' });
      return;
    }

    const fromMs = Date.parse(fromRaw);
    const toMs = Date.parse(toRaw);
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs >= toMs) {
      res.status(400).json({ error: 'Некорректный диапазон дат.', code: 'BAD_REQUEST' });
      return;
    }

    const nowMs = Date.now();
    const clampedToMs = Math.min(toMs, nowMs);
    const clampedFromMs = Math.max(fromMs, clampedToMs - 15 * 365 * DAY_MS);

    const cacheKey = `cont|${instrumentId}|${Math.floor(clampedFromMs / DAY_MS)}|${Math.floor(clampedToMs / DAY_MS)}`;
    const cached = continuousCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      res.json(cached.data);
      return;
    }

    const allFutures = await loadAllFuturesIncludingExpired();
    const anchor = allFutures.find((f) => f.uid === instrumentId || f.figi === instrumentId);

    if (!anchor) {
      res.status(404).json({ error: 'Фьючерсный контракт не найден в справочнике Т-Инвестиции.', code: 'NOT_FOUND' });
      return;
    }

    // Вечные фьючерсы не нуждаются в склейке — загружаем их историю напрямую
    if (anchor.isPerpetual) {
      const candleMap = new Map<string, NormalizedCandle>();
      let cursor = clampedFromMs;
      let chunkIdx = 0;
      while (cursor < clampedToMs && chunkIdx < 4) {
        const next = Math.min(cursor + 5 * 365 * DAY_MS, clampedToMs);
        const data = await callTInvest<{ candles?: RawCandle[] }>(
          'tinkoff.public.invest.api.contract.v1.MarketDataService/GetCandles',
          {
            instrumentId: anchor.uid,
            from: new Date(cursor).toISOString(),
            to: new Date(next).toISOString(),
            interval: 'CANDLE_INTERVAL_DAY',
          }
        );
        for (const c of data.candles ?? []) {
          if (!c.time) continue;
          const open = parseQuotation(c.open);
          const high = parseQuotation(c.high);
          const low = parseQuotation(c.low);
          const close = parseQuotation(c.close);
          if (open <= 0 || high <= 0 || low <= 0 || close <= 0) continue;
          candleMap.set(c.time, {
            time: c.time,
            open,
            high,
            low,
            close,
            volume: Number(c.volume ?? 0) || 0,
          });
        }
        cursor = next;
        chunkIdx++;
      }
      const candles = Array.from(candleMap.values()).sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
      const payload = {
        candles,
        truncated: false,
        stitchMeta: {
          basicAsset: anchor.basicAsset || anchor.ticker,
          contractsCount: 1,
          adjusted: false,
          contracts: [
            {
              ticker: anchor.ticker,
              from: candles[0]?.time ?? '',
              to: candles[candles.length - 1]?.time ?? '',
              barsCount: candles.length,
            },
          ],
        },
      };
      continuousCache.set(cacheKey, { data: payload, expiresAt: Date.now() + 10 * 60 * 1000 });
      res.json(payload);
      return;
    }

    const anchorRoot = tickerRootPrefix(anchor.ticker);
    const anchorBasic = anchor.basicAsset?.toLowerCase() ?? '';

    // Подбираем ту же серию (совпадает базовый актив + валюта + класс + размер контракта/корень тикера)
    const family = allFutures
      .filter((f) => {
        if (f.isPerpetual) return false;
        if (f.classCode !== anchor.classCode) return false;
        if (f.currency !== anchor.currency) return false;
        if (f.expirationMs < clampedFromMs - 45 * DAY_MS) return false;
        if (f.expirationMs > nowMs + 160 * DAY_MS) return false;

        const sameRoot = tickerRootPrefix(f.ticker) === anchorRoot;
        const sameBasic = anchorBasic && f.basicAsset?.toLowerCase() === anchorBasic;
        const sameSize =
          anchor.basicAssetSizeNum <= 0 ||
          f.basicAssetSizeNum <= 0 ||
          Math.abs(f.basicAssetSizeNum - anchor.basicAssetSizeNum) < 0.001;

        return sameRoot && (!anchorBasic || sameBasic) && sameSize;
      })
      .sort((a, b) => a.expirationMs - b.expirationMs);

    // Ограничиваем максимальное число контрактов, чтобы не упереться в лимит запросов API
    const selected = family.length > 48 ? family.slice(family.length - 48) : family;
    if (selected.length === 0) {
      res.status(404).json({ error: 'Не найдено архивных серий для склейки.', code: 'NOT_FOUND' });
      return;
    }

    interface ContractSlice {
      ticker: string;
      expirationMs: number;
      candles: NormalizedCandle[];
    }

    const slices: ContractSlice[] = [];
    for (let i = 0; i < selected.length; i++) {
      const f = selected[i];
      const prevExp = i > 0 ? selected[i - 1].expirationMs : clampedFromMs;
      // Берём небольшой нахлёст (12 дней) для расчёта точного коэффициента склейки на стыке
      const segFrom = Math.max(clampedFromMs - 14 * DAY_MS, prevExp - 14 * DAY_MS, f.expirationMs - 240 * DAY_MS);
      const segTo = Math.min(nowMs, f.expirationMs + 2 * DAY_MS);
      if (segFrom >= segTo) continue;

      try {
        const data = await callTInvest<{ candles?: RawCandle[] }>(
          'tinkoff.public.invest.api.contract.v1.MarketDataService/GetCandles',
          {
            instrumentId: f.uid,
            from: new Date(segFrom).toISOString(),
            to: new Date(segTo).toISOString(),
            interval: 'CANDLE_INTERVAL_DAY',
          }
        );

        const cmap = new Map<string, NormalizedCandle>();
        for (const c of data.candles ?? []) {
          if (!c.time) continue;
          const open = parseQuotation(c.open);
          const high = parseQuotation(c.high);
          const low = parseQuotation(c.low);
          const close = parseQuotation(c.close);
          if (open <= 0 || high <= 0 || low <= 0 || close <= 0) continue;
          cmap.set(c.time, {
            time: c.time,
            open,
            high,
            low,
            close,
            volume: Number(c.volume ?? 0) || 0,
          });
        }
        const sorted = Array.from(cmap.values()).sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
        if (sorted.length > 0) {
          slices.push({ ticker: f.ticker, expirationMs: f.expirationMs, candles: sorted });
        }
      } catch (err) {
        // Если отдельный старый архивный контракт вернул 404/пусто — пропускаем его без срыва всей склейки
        if (err instanceof TInvestError && (err.code === 'TOKEN_INVALID' || err.code === 'SSL_ERROR' || err.code === 'TOKEN_MISSING')) {
          throw err;
        }
      }

      if (i < selected.length - 1) {
        await sleep(35);
      }
    }

    if (slices.length === 0) {
      res.status(404).json({ error: 'API Т-Инвестиции не вернул исторических свечей по сериям этого фьючерса.', code: 'NOT_FOUND' });
      return;
    }

    // Обратная пропорциональная склейка (Backward Ratio Adjustment) от самого свежего контракта к старым
    const dayKey = (iso: string) => iso.slice(0, 10);
    let currentFactor = 1;
    const mergedMap = new Map<string, NormalizedCandle>();
    const contractInfos: Array<{ ticker: string; from: string; to: string; barsCount: number }> = [];

    // Идём с конца (от последнего контракта к первому)
    let nextCutoffMs = Number.MAX_SAFE_INTEGER;
    let nextSliceMap = new Map<string, NormalizedCandle>();

    for (let i = slices.length - 1; i >= 0; i--) {
      const slice = slices[i];
      let sliceRolloverMs = nextCutoffMs;

      if (i < slices.length - 1 && nextSliceMap.size > 0) {
        // Ищем последний общий торговый день для расчёта точного ratio = newClose / oldClose
        let overlapOld: NormalizedCandle | null = null;
        let overlapNew: NormalizedCandle | null = null;
        for (let k = slice.candles.length - 1; k >= 0; k--) {
          const oldC = slice.candles[k];
          const newC = nextSliceMap.get(dayKey(oldC.time));
          if (newC && oldC.close > 0) {
            overlapOld = oldC;
            overlapNew = newC;
            break;
          }
        }

        if (overlapOld && overlapNew) {
          const ratio = overlapNew.close / overlapOld.close;
          if (Number.isFinite(ratio) && ratio > 0.4 && ratio < 2.5) {
            currentFactor *= ratio;
          }
          sliceRolloverMs = Date.parse(overlapOld.time);
        } else {
          // Фоллбэк: состыковать по последней свече старого и первой свече нового
          const oldestNew = Array.from(nextSliceMap.values()).sort(
            (a, b) => Date.parse(a.time) - Date.parse(b.time)
          )[0];
          const lastOld = slice.candles[slice.candles.length - 1];
          if (oldestNew && lastOld && lastOld.close > 0) {
            const ratio = oldestNew.open / lastOld.close;
            if (Number.isFinite(ratio) && ratio > 0.4 && ratio < 2.5) {
              currentFactor *= ratio;
            }
            sliceRolloverMs = Date.parse(oldestNew.time) - 1;
          }
        }
      }

      const usedCandles: NormalizedCandle[] = [];
      for (const c of slice.candles) {
        const ms = Date.parse(c.time);
        if (ms < clampedFromMs) continue;
        if (i < slices.length - 1 && ms >= sliceRolloverMs) continue;
        const adj: NormalizedCandle = {
          time: c.time,
          open: c.open * currentFactor,
          high: c.high * currentFactor,
          low: c.low * currentFactor,
          close: c.close * currentFactor,
          volume: c.volume,
        };
        mergedMap.set(dayKey(c.time), adj);
        usedCandles.push(adj);
      }

      if (usedCandles.length > 0) {
        contractInfos.push({
          ticker: slice.ticker,
          from: usedCandles[0].time,
          to: usedCandles[usedCandles.length - 1].time,
          barsCount: usedCandles.length,
        });
      }

      // Запоминаем карту не-скорректированных свечей текущего контракта для расчёта ratio со следующим более старым
      nextSliceMap = new Map<string, NormalizedCandle>();
      for (const c of slice.candles) nextSliceMap.set(dayKey(c.time), c);
      nextCutoffMs = Math.min(nextCutoffMs, slice.candles[0] ? Date.parse(slice.candles[0].time) : nextCutoffMs);
    }

    contractInfos.reverse();
    const candles = Array.from(mergedMap.values()).sort((a, b) => Date.parse(a.time) - Date.parse(b.time));

    if (continuousCache.size >= 15) {
      const oldestKey = continuousCache.keys().next().value;
      if (oldestKey) continuousCache.delete(oldestKey);
    }

    const payload = {
      candles,
      truncated: family.length > 48,
      stitchMeta: {
        basicAsset: anchor.basicAsset || anchorRoot,
        contractsCount: contractInfos.length,
        adjusted: contractInfos.length > 1,
        contracts: contractInfos,
      },
    };
    continuousCache.set(cacheKey, { data: payload, expiresAt: Date.now() + 10 * 60 * 1000 });
    res.json(payload);
  } catch (err) {
    if (err instanceof TInvestError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: 'Не удалось выполнить склейку серий фьючерсов.', code: 'UNKNOWN' });
  }
});

// JSON 404 для неизвестных /api/* маршрутов
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

async function startServer() {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`МосПаттерн server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
