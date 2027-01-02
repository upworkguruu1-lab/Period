import type {
  AnalysisResult,
  Candle,
  MoveEvent,
  SavedTradePlanItem,
  SeasonalWindow,
  VolatilityCluster,
  YearlyPattern,
} from '../types/market';

const MAX_CSV_BYTES = 15 * 1024 * 1024;

function parseNum(raw: string): number {
  const cleaned = raw.trim().replace(/\s+/g, '').replace(',', '.');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : NaN;
}

function parseDateTime(dateStr: string, timeStr?: string): string | null {
  const d = dateStr.trim();
  const t = (timeStr ?? '').trim();

  // ISO: 2025-03-14T10:00:00Z или 2025-03-14 10:00:00
  if (/^\d{4}-\d{2}-\d{2}/.test(d)) {
    const combined = t && !d.includes('T') && !d.includes(' ') ? `${d}T${normalizeTime(t)}` : d.replace(' ', 'T');
    const withTz = /[Z+-]\d{0,2}:?\d{0,2}$/.test(combined) ? combined : `${combined}+03:00`;
    const ms = Date.parse(withTz);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }

  // DD.MM.YYYY или DD/MM/YYYY
  const dmy = d.match(/^(\d{2})[./](\d{2})[./](\d{4})(?:\s+(\d{2}:\d{2}(?::\d{2})?))?$/);
  if (dmy) {
    const [, dd, mm, yyyy, inlineTime] = dmy;
    const tm = normalizeTime(t || inlineTime || '10:00:00');
    const ms = Date.parse(`${yyyy}-${mm}-${dd}T${tm}+03:00`);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }

  // Finam YYYYMMDD + HHMMSS (или YYMMDD)
  const ymd = d.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (ymd) {
    const [, yyyy, mm, dd] = ymd;
    const tm = normalizeTime(t || '10:00:00');
    const ms = Date.parse(`${yyyy}-${mm}-${dd}T${tm}+03:00`);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }

  const ymdShort = d.match(/^(\d{2})(\d{2})(\d{2})$/);
  if (ymdShort) {
    const [, yy, mm, dd] = ymdShort;
    const yyyy = Number(yy) > 70 ? `19${yy}` : `20${yy}`;
    const tm = normalizeTime(t || '10:00:00');
    const ms = Date.parse(`${yyyy}-${mm}-${dd}T${tm}+03:00`);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }

  const fallback = Date.parse(t ? `${d} ${t}` : d);
  return Number.isFinite(fallback) ? new Date(fallback).toISOString() : null;
}

function normalizeTime(raw: string): string {
  const s = raw.trim();
  if (/^\d{2}:\d{2}:\d{2}$/.test(s)) return s;
  if (/^\d{2}:\d{2}$/.test(s)) return `${s}:00`;
  if (/^\d{6}$/.test(s)) return `${s.slice(0, 2)}:${s.slice(2, 4)}:${s.slice(4, 6)}`;
  if (/^\d{4}$/.test(s)) return `${s.slice(0, 2)}:${s.slice(2, 4)}:00`;
  return '10:00:00';
}

function detectDelimiter(header: string): string {
  const semis = (header.match(/;/g) ?? []).length;
  const tabs = (header.match(/\t/g) ?? []).length;
  const commas = (header.match(/,/g) ?? []).length;
  if (tabs >= semis && tabs >= commas && tabs > 0) return '\t';
  if (semis >= commas && semis > 0) return ';';
  return ',';
}

function normalizeHeader(h: string): string {
  return h.trim().replace(/^<|>$/g, '').replace(/^"|"$/g, '').toLowerCase();
}

export function parseCandlesCsv(text: string): { candles: Candle[]; tickerHint?: string } {
  if (text.length > MAX_CSV_BYTES) {
    throw new Error('Файл слишком большой (максимум 15 МБ).');
  }

  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 3) {
    throw new Error('CSV-файл содержит слишком мало строк (нужен заголовок и минимум 2 свечи).');
  }

  const delim = detectDelimiter(lines[0]);
  const headers = lines[0].split(delim).map(normalizeHeader);

  const findIdx = (patterns: string[]): number =>
    headers.findIndex((h) => patterns.some((p) => h === p || h.includes(p)));

  const tickerIdx = findIdx(['ticker', 'тикер', 'symbol', 'secid']);
  const dateTimeIdx = findIdx(['datetime', 'timestamp', 'tradedate', 'utc', 'time_iso']);
  const dateIdx = findIdx(['date', 'дата', 'begin']);
  const timeIdx = findIdx(['time', 'время']);
  const openIdx = findIdx(['open', 'откр']);
  const highIdx = findIdx(['high', 'макс']);
  const lowIdx = findIdx(['low', 'мин']);
  const closeIdx = findIdx(['close', 'закр']);
  const volIdx = findIdx(['vol', 'volume', 'объем', 'объём']);

  const useSingleDate = dateTimeIdx >= 0;
  const effDateIdx = useSingleDate ? dateTimeIdx : dateIdx >= 0 ? dateIdx : timeIdx;

  if (effDateIdx < 0 || openIdx < 0 || highIdx < 0 || lowIdx < 0 || closeIdx < 0) {
    throw new Error(
      'Не распознаны колонки OHLC. Ожидаются заголовки: Date/Time (или DateTime), Open, High, Low, Close, Volume.'
    );
  }

  const candleMap = new Map<string, Candle>();
  let tickerHint: string | undefined;

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(delim).map((c) => c.trim().replace(/^"|"$/g, ''));
    if (cols.length < 4) continue;

    if (!tickerHint && tickerIdx >= 0 && cols[tickerIdx]) {
      tickerHint = cols[tickerIdx].slice(0, 24);
    }

    const rawDate = cols[effDateIdx] ?? '';
    const rawTime = !useSingleDate && timeIdx >= 0 && timeIdx !== effDateIdx ? cols[timeIdx] : undefined;
    const iso = parseDateTime(rawDate, rawTime);
    if (!iso) continue;

    const open = parseNum(cols[openIdx] ?? '');
    const high = parseNum(cols[highIdx] ?? '');
    const low = parseNum(cols[lowIdx] ?? '');
    const close = parseNum(cols[closeIdx] ?? '');
    const volume = volIdx >= 0 ? Math.max(0, parseNum(cols[volIdx] ?? '') || 0) : 0;

    if (
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      open <= 0 ||
      high <= 0 ||
      low <= 0 ||
      close <= 0
    ) {
      continue;
    }

    candleMap.set(iso, { time: iso, open, high, low, close, volume });
  }

  const candles = Array.from(candleMap.values()).sort(
    (a, b) => Date.parse(a.time) - Date.parse(b.time)
  );

  if (candles.length < 5) {
    throw new Error('Не удалось извлечь достаточное количество корректных свечей из CSV.');
  }

  return { candles, tickerHint };
}

function csvEscape(value: string | number): string {
  const s = String(value);
  if (/[;"\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function triggerDownload(filename: string, content: string) {
  const blob = new Blob(['\uFEFF' + content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportEventsCsv(ticker: string, events: MoveEvent[]) {
  const header = [
    'Начало (МСК)',
    'Окончание (МСК)',
    'Направление',
    'Изменение %',
    'Цена начала',
    'Цена конца',
    'Свечей',
    'Объём',
    'ATR кратность',
  ];
  const rows = events.map((e) => [
    e.mskStart.label,
    e.mskEnd.label,
    e.direction === 'up' ? 'Рост' : 'Падение',
    e.changePct.toFixed(2),
    e.startPrice,
    e.endPrice,
    e.barsCount,
    Math.round(e.volumeSum),
    e.atrRatio.toFixed(2),
  ]);
  const csv = [header, ...rows].map((r) => r.map(csvEscape).join(';')).join('\r\n');
  triggerDownload(`mospattern_events_${ticker}.csv`, csv);
}

export function exportClustersCsv(ticker: string, clusters: VolatilityCluster[]) {
  const header = [
    'Тип',
    'Начало (МСК)',
    'Окончание (МСК)',
    'Свечей',
    'Импульсов',
    'Рост',
    'Падение',
    'Итог %',
    'Макс импульс %',
    'Сумма |%|',
    'Сред ATR %',
    'Пик ATR %',
    'x от базы',
  ];
  const rows = clusters.map((c) => [
    c.kind === 'event_cluster' ? 'Кластер импульсов' : 'Режим волатильности',
    c.label.split(' — ')[0] ?? c.startTime,
    c.label.split(' — ')[1] ?? c.endTime,
    c.barsCount,
    c.eventCount,
    c.upCount,
    c.downCount,
    c.netChangePct.toFixed(2),
    c.maxMovePct.toFixed(2),
    c.cumulativeAbsMovePct.toFixed(2),
    c.avgAtrPct.toFixed(2),
    c.peakAtrPct.toFixed(2),
    c.atrMultiplier.toFixed(2),
  ]);
  const csv = [header, ...rows].map((r) => r.map(csvEscape).join(';')).join('\r\n');
  triggerDownload(`mospattern_clusters_${ticker}.csv`, csv);
}

export function exportSeasonalityCsv(ticker: string, windows: SeasonalWindow[]) {
  const header = [
    'Окно',
    'Группа',
    'Наблюдений',
    'Попаданий',
    'Вероятность %',
    'Рост',
    'Падение',
    'Сред |%|',
    'Медиана |%|',
    'Макс рост %',
    'Макс падение %',
    'Лет в выборке',
  ];
  const rows = windows.map((w) => [
    w.label,
    w.group,
    w.totalSamples,
    w.hitCount,
    w.hitRatePct.toFixed(2),
    w.upCount,
    w.downCount,
    w.avgAbsMovePct.toFixed(2),
    w.medianAbsMovePct.toFixed(2),
    w.maxUpPct.toFixed(2),
    w.maxDownPct.toFixed(2),
    w.yearsObserved,
  ]);
  const csv = [header, ...rows].map((r) => r.map(csvEscape).join(';')).join('\r\n');
  triggerDownload(`mospattern_seasonality_${ticker}.csv`, csv);
}

export function exportYearlyPatternsCsv(ticker: string, patterns: YearlyPattern[], thresholdPct: number) {
  const header = [
    'Период',
    'Дней',
    'Направление',
    `Порог %`,
    'Совпало лет',
    'Всего лет',
    'Совпадение %',
    'Средний итог %',
    'Медиана %',
    'Сред. MFE %',
    'Макс. MFE %',
    'Сред. MAE %',
    'Макс. просадка MAE %',
    'Рек. Stop Loss %',
    'Рек. Take Profit %',
    'R/R',
    'Мин. итог %',
    'Макс. итог %',
    'Лучший год',
    'Худший год',
  ];
  const rows = patterns.map((p) => [
    p.label,
    p.durationDays,
    p.direction === 'up' ? 'Рост' : 'Падение',
    thresholdPct.toFixed(1),
    p.yearsMatched,
    p.yearsTotal,
    p.hitRatePct.toFixed(1),
    p.avgReturnPct.toFixed(2),
    p.medianReturnPct.toFixed(2),
    p.avgMfePct.toFixed(2),
    p.maxMfePct.toFixed(2),
    p.avgMaePct.toFixed(2),
    p.worstMaePct.toFixed(2),
    p.recommendedSlPct.toFixed(2),
    p.recommendedTpPct.toFixed(2),
    p.riskRewardRatio.toFixed(2),
    p.minReturnPct.toFixed(2),
    p.maxReturnPct.toFixed(2),
    p.bestYear,
    p.worstYear,
  ]);
  const csv = [header, ...rows].map((r) => r.map(csvEscape).join(';')).join('\r\n');
  triggerDownload(`mospattern_yearly_${ticker}.csv`, csv);
}

export function exportYearOutcomesCsv(ticker: string, pattern: YearlyPattern) {
  const header = [
    'Год',
    'Период',
    'Дата входа',
    'Цена входа',
    'Дата выхода',
    'Цена выхода',
    'Итог %',
    'MFE %',
    'MAE %',
    'Цель достигнута',
  ];
  const rows = pattern.yearResults.map((r) => [
    r.year,
    pattern.label,
    r.entryDateLabel,
    r.entryPrice.toFixed(4),
    r.exitDateLabel,
    r.exitPrice.toFixed(4),
    r.returnPct.toFixed(2),
    r.mfePct.toFixed(2),
    r.maePct.toFixed(2),
    r.matchedThreshold ? 'Да' : 'Нет',
  ]);
  const csv = [header, ...rows].map((r) => r.map(csvEscape).join(';')).join('\r\n');
  triggerDownload(`mospattern_${ticker}_${pattern.startMonth}-${pattern.startDay}_${pattern.endMonth}-${pattern.endDay}.csv`, csv);
}

export function exportTradePlanCsv(items: SavedTradePlanItem[]) {
  const header = [
    'Тикер',
    'Инструмент',
    'Период',
    'Дней',
    'Направление',
    'Цель %',
    'Совпало лет',
    'Всего лет',
    'Совпадение %',
    'Средний итог %',
    'Медиана %',
    'Сред. MFE %',
    'Макс. просадка MAE %',
    'Рек. Stop Loss %',
    'Рек. Take Profit %',
    'R/R',
    'Заметка',
  ];
  const rows = items.map((item) => [
    item.ticker,
    item.instrumentName,
    item.label,
    item.durationDays,
    item.direction === 'up' ? 'Рост' : 'Падение',
    item.direction === 'up' ? `+${item.targetThresholdPct.toFixed(1)}` : `-${item.targetThresholdPct.toFixed(1)}`,
    item.yearsMatched,
    item.yearsTotal,
    item.hitRatePct.toFixed(1),
    item.avgReturnPct.toFixed(2),
    item.medianReturnPct.toFixed(2),
    item.avgMfePct.toFixed(2),
    item.worstMaePct.toFixed(2),
    item.recommendedSlPct !== undefined ? item.recommendedSlPct.toFixed(2) : '',
    item.recommendedTpPct !== undefined ? item.recommendedTpPct.toFixed(2) : '',
    item.riskRewardRatio !== undefined ? item.riskRewardRatio.toFixed(2) : '',
    item.note,
  ]);
  const csv = [header, ...rows].map((r) => r.map(csvEscape).join(';')).join('\r\n');
  triggerDownload('mospattern_trade_plan.csv', csv);
}

export function exportActiveTabCsv(
  ticker: string,
  tab: string,
  analysis: AnalysisResult | null,
  yearlyPatterns?: YearlyPattern[],
  thresholdPct = 2.0,
  tradePlan?: SavedTradePlanItem[]
) {
  if (tab === 'plan' && tradePlan) {
    exportTradePlanCsv(tradePlan);
    return;
  }
  if (!analysis) return;
  if (tab === 'yearly' && yearlyPatterns) {
    exportYearlyPatternsCsv(ticker, yearlyPatterns, thresholdPct);
    return;
  }
  if (tab === 'seasonality') {
    exportSeasonalityCsv(ticker, [
      ...analysis.byMonth,
      ...analysis.byDayRange,
      ...analysis.byWeekday,
      ...analysis.byHour,
    ]);
    return;
  }
  if (tab === 'clusters') {
    exportClustersCsv(ticker, [...analysis.eventClusters, ...analysis.volRegimes]);
    return;
  }
  exportEventsCsv(ticker, analysis.events);
}
