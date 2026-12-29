import type {
  AnalysisParams,
  AnalysisResult,
  Candle,
  HeatmapMatrix,
  MoveEvent,
  MskParts,
  SeasonalWindow,
  SeasonalityGroup,
  VolatilityCluster,
} from '../types/market';

export const MONTH_NAMES_RU = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];

export const MONTH_SHORT_RU = [
  'Янв',
  'Фев',
  'Мар',
  'Апр',
  'Май',
  'Июн',
  'Июл',
  'Авг',
  'Сен',
  'Окт',
  'Ноя',
  'Дек',
];

export const WEEKDAY_NAMES_RU = [
  'Понедельник',
  'Вторник',
  'Среда',
  'Четверг',
  'Пятница',
  'Суббота',
  'Воскресенье',
];

export const WEEKDAY_SHORT_RU = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

const DAY_RANGES = [
  { key: '1-5', label: '1–5 число', min: 1, max: 5, order: 1 },
  { key: '6-10', label: '6–10 число', min: 6, max: 10, order: 2 },
  { key: '11-15', label: '11–15 число', min: 11, max: 15, order: 3 },
  { key: '16-20', label: '16–20 число', min: 16, max: 20, order: 4 },
  { key: '21-25', label: '21–25 число', min: 21, max: 25, order: 5 },
  { key: '26-31', label: '26–31 число', min: 26, max: 31, order: 6 },
];

const mskFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Moscow',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  weekday: 'short',
  hour12: false,
});

const WEEKDAY_MAP: Record<string, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
  Sun: 6,
};

export function extractMskParts(isoTime: string, includeTime: boolean): MskParts {
  const d = new Date(isoTime);
  if (Number.isNaN(d.getTime())) {
    return {
      year: 1970,
      month: 1,
      day: 1,
      weekday: 0,
      hour: 0,
      minute: 0,
      dateKey: isoTime.slice(0, 10),
      label: isoTime,
    };
  }
  const parts = mskFormatter.formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const year = Number(get('year'));
  const month = Number(get('month'));
  const day = Number(get('day'));
  const rawHour = Number(get('hour'));
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(get('minute'));
  const weekday = WEEKDAY_MAP[get('weekday')] ?? 0;

  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  const hh = String(hour).padStart(2, '0');
  const min = String(minute).padStart(2, '0');
  const dateKey = `${year}-${mm}-${dd}`;
  const label = includeTime ? `${dd}.${mm}.${year} ${hh}:${min}` : `${dd}.${mm}.${year}`;

  return { year, month, day, weekday, hour, minute, dateKey, label };
}

export function detectIsIntraday(candles: Candle[]): boolean {
  if (candles.length < 3) return false;
  const diffs: number[] = [];
  const sampleCount = Math.min(candles.length - 1, 30);
  for (let i = 1; i <= sampleCount; i++) {
    const dt = Date.parse(candles[i].time) - Date.parse(candles[i - 1].time);
    if (dt > 0) diffs.push(dt);
  }
  if (!diffs.length) return false;
  diffs.sort((a, b) => a - b);
  const medianMs = diffs[Math.floor(diffs.length / 2)];
  return medianMs < 20 * 60 * 60 * 1000;
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function percentile(values: number[], pct: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((pct / 100) * sorted.length)));
  return sorted[idx];
}

export function computeAtrPctSeries(candles: Candle[], period: number): number[] {
  const n = candles.length;
  if (n === 0) return [];
  const safePeriod = Math.max(2, Math.min(60, Math.round(period)));
  const trPct = new Array<number>(n).fill(0);

  for (let i = 0; i < n; i++) {
    const c = candles[i];
    if (i === 0) {
      trPct[i] = c.open > 0 ? ((c.high - c.low) / c.open) * 100 : 0;
    } else {
      const prevClose = candles[i - 1].close;
      const tr = Math.max(
        c.high - c.low,
        Math.abs(c.high - prevClose),
        Math.abs(c.low - prevClose)
      );
      trPct[i] = prevClose > 0 ? (tr / prevClose) * 100 : 0;
    }
  }

  const atr = new Array<number>(n).fill(0);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += trPct[i];
    if (i >= safePeriod) {
      sum -= trPct[i - safePeriod];
      atr[i] = sum / safePeriod;
    } else {
      atr[i] = sum / (i + 1);
    }
  }
  return atr;
}

function getDayRangeMeta(day: number) {
  return DAY_RANGES.find((r) => day >= r.min && day <= r.max) ?? DAY_RANGES[DAY_RANGES.length - 1];
}

function getDominant(up: number, down: number): 'up' | 'down' | 'mixed' {
  if (up === 0 && down === 0) return 'mixed';
  const ratio = up / (up + down);
  if (ratio >= 0.62) return 'up';
  if (ratio <= 0.38) return 'down';
  return 'mixed';
}

export function runAnalysis(candles: Candle[], params: AnalysisParams): AnalysisResult {
  const n = candles.length;
  const isIntraday = detectIsIntraday(candles);
  const mskList = candles.map((c) => extractMskParts(c.time, isIntraday));

  const atrPctSeries = computeAtrPctSeries(candles, params.atrPeriod);
  const validAtr = atrPctSeries.filter((v) => v > 0);
  const baselineAtrPct = validAtr.length ? median(validAtr) : 0;
  const atrThresholdPct = validAtr.length ? percentile(validAtr, params.volPercentile) : 0;

  const threshold = Math.max(0.1, params.thresholdPct);
  const events: MoveEvent[] = [];

  const matchesDirection = (changePct: number): boolean => {
    if (params.direction === 'up') return changePct >= threshold;
    if (params.direction === 'down') return changePct <= -threshold;
    return Math.abs(changePct) >= threshold;
  };

  if (params.mode === 'close_to_close') {
    for (let i = 1; i < n; i++) {
      const prevClose = candles[i - 1].close;
      if (prevClose <= 0) continue;
      const changePct = ((candles[i].close - prevClose) / prevClose) * 100;
      if (!matchesDirection(changePct)) continue;

      const atr = atrPctSeries[i] || baselineAtrPct || 1;
      events.push({
        id: `ev-${i}`,
        startIndex: i - 1,
        endIndex: i,
        startTime: candles[i - 1].time,
        endTime: candles[i].time,
        direction: changePct >= 0 ? 'up' : 'down',
        changePct,
        absChangePct: Math.abs(changePct),
        startPrice: prevClose,
        endPrice: candles[i].close,
        barsCount: 1,
        volumeSum: candles[i].volume,
        atrRatio: atr > 0 ? Math.abs(changePct) / atr : 1,
        mskStart: mskList[i - 1],
        mskEnd: mskList[i],
      });
    }
  } else if (params.mode === 'bar_range') {
    for (let i = 0; i < n; i++) {
      const c = candles[i];
      if (c.open <= 0) continue;
      const rangePct = ((c.high - c.low) / c.open) * 100;
      const dir: 'up' | 'down' = c.close >= c.open ? 'up' : 'down';
      const signed = dir === 'up' ? rangePct : -rangePct;
      if (!matchesDirection(signed)) continue;

      const atr = atrPctSeries[i] || baselineAtrPct || 1;
      events.push({
        id: `ev-${i}`,
        startIndex: i,
        endIndex: i,
        startTime: c.time,
        endTime: c.time,
        direction: dir,
        changePct: signed,
        absChangePct: rangePct,
        startPrice: dir === 'up' ? c.low : c.high,
        endPrice: dir === 'up' ? c.high : c.low,
        barsCount: 1,
        volumeSum: c.volume,
        atrRatio: atr > 0 ? rangePct / atr : 1,
        mskStart: mskList[i],
        mskEnd: mskList[i],
      });
    }
  } else {
    // rolling_window: непересекающиеся импульсные волны в пределах окна N баров
    const win = Math.max(2, Math.min(30, Math.round(params.windowBars)));
    let i = 0;
    while (i < n - 1) {
      const startPrice = candles[i].close;
      if (startPrice <= 0) {
        i++;
        continue;
      }
      const endLimit = Math.min(n - 1, i + win);
      let bestEndIdx = -1;
      let bestChange = 0;
      let bestAbs = 0;

      for (let j = i + 1; j <= endLimit; j++) {
        const ch = ((candles[j].close - startPrice) / startPrice) * 100;
        if (matchesDirection(ch) && Math.abs(ch) > bestAbs) {
          bestAbs = Math.abs(ch);
          bestChange = ch;
          bestEndIdx = j;
        }
      }

      if (bestEndIdx !== -1) {
        let volSum = 0;
        for (let k = i + 1; k <= bestEndIdx; k++) {
          volSum += candles[k].volume;
        }
        const atr = atrPctSeries[bestEndIdx] || baselineAtrPct || 1;
        events.push({
          id: `ev-${i}-${bestEndIdx}`,
          startIndex: i,
          endIndex: bestEndIdx,
          startTime: candles[i].time,
          endTime: candles[bestEndIdx].time,
          direction: bestChange >= 0 ? 'up' : 'down',
          changePct: bestChange,
          absChangePct: bestAbs,
          startPrice,
          endPrice: candles[bestEndIdx].close,
          barsCount: bestEndIdx - i,
          volumeSum: volSum,
          atrRatio: atr > 0 ? bestAbs / atr : 1,
          mskStart: mskList[i],
          mskEnd: mskList[bestEndIdx],
        });
        i = bestEndIdx + 1;
      } else {
        i++;
      }
    }
  }

  // Строим сезонные окна по всем измерениям
  const buildSeasonal = (
    group: SeasonalityGroup,
    getBucket: (m: MskParts) => { key: string; label: string; order: number }
  ): SeasonalWindow[] => {
    const sampleBuckets = new Map<
      string,
      { label: string; order: number; totalSamples: number; years: Set<number> }
    >();

    for (let i = 0; i < n; i++) {
      const b = getBucket(mskList[i]);
      let rec = sampleBuckets.get(b.key);
      if (!rec) {
        rec = { label: b.label, order: b.order, totalSamples: 0, years: new Set() };
        sampleBuckets.set(b.key, rec);
      }
      rec.totalSamples++;
      rec.years.add(mskList[i].year);
    }

    const eventBuckets = new Map<string, MoveEvent[]>();
    for (const ev of events) {
      const b = getBucket(ev.mskEnd);
      let arr = eventBuckets.get(b.key);
      if (!arr) {
        arr = [];
        eventBuckets.set(b.key, arr);
      }
      arr.push(ev);
    }

    const windows: SeasonalWindow[] = [];
    for (const [key, meta] of sampleBuckets.entries()) {
      const bucketEvents = eventBuckets.get(key) ?? [];
      const upEvents = bucketEvents.filter((e) => e.direction === 'up');
      const downEvents = bucketEvents.filter((e) => e.direction === 'down');
      const absMoves = bucketEvents.map((e) => e.absChangePct);
      const signedMoves = bucketEvents.map((e) => e.changePct);

      const hitCount = bucketEvents.length;
      const totalSamples = meta.totalSamples;
      const hitRatePct = totalSamples > 0 ? Math.min(100, (hitCount / totalSamples) * 100) : 0;

      windows.push({
        id: `${group}-${key}`,
        group,
        key,
        label: meta.label,
        sortOrder: meta.order,
        totalSamples,
        hitCount,
        hitRatePct,
        upCount: upEvents.length,
        downCount: downEvents.length,
        avgAbsMovePct: absMoves.length ? absMoves.reduce((a, b) => a + b, 0) / absMoves.length : 0,
        medianAbsMovePct: median(absMoves),
        avgSignedMovePct: signedMoves.length
          ? signedMoves.reduce((a, b) => a + b, 0) / signedMoves.length
          : 0,
        maxUpPct: upEvents.length ? Math.max(...upEvents.map((e) => e.changePct)) : 0,
        maxDownPct: downEvents.length ? Math.min(...downEvents.map((e) => e.changePct)) : 0,
        dominantDirection: getDominant(upEvents.length, downEvents.length),
        yearsObserved: meta.years.size,
        eventIds: bucketEvents.map((e) => e.id),
        highlightRanges: bucketEvents.map((e) => ({
          startIndex: e.startIndex,
          endIndex: e.endIndex,
          direction: e.direction,
        })),
      });
    }

    return windows.sort((a, b) => a.sortOrder - b.sortOrder);
  };

  const byMonth = buildSeasonal('month', (m) => ({
    key: String(m.month),
    label: MONTH_NAMES_RU[m.month - 1] ?? String(m.month),
    order: m.month,
  }));

  const byWeekday = buildSeasonal('weekday', (m) => ({
    key: String(m.weekday),
    label: WEEKDAY_NAMES_RU[m.weekday] ?? String(m.weekday),
    order: m.weekday,
  }));

  const byDayOfMonth = buildSeasonal('dayOfMonth', (m) => ({
    key: String(m.day),
    label: `${m.day}-е число`,
    order: m.day,
  }));

  const byDayRange = buildSeasonal('halfDecade', (m) => {
    const r = getDayRangeMeta(m.day);
    return { key: r.key, label: r.label, order: r.order };
  });

  const byHour = isIntraday
    ? buildSeasonal('hour', (m) => ({
        key: String(m.hour),
        label: `${String(m.hour).padStart(2, '0')}:00 МСК`,
        order: m.hour,
      }))
    : [];

  // Топ повторяющихся окон (минимум 2 попадания или самые статистически весомые)
  const candidateWindows = [...byMonth, ...byDayRange, ...byWeekday, ...byHour].filter(
    (w) => w.totalSamples >= Math.max(3, Math.floor(n * 0.015)) && w.hitCount >= 2
  );
  const topWindows = candidateWindows
    .sort((a, b) => b.hitRatePct - a.hitRatePct || b.hitCount - a.hitCount)
    .slice(0, 12);

  // Построение тепловых карт
  const buildHeatmap = (
    title: string,
    xLabels: string[],
    yLabels: string[],
    getCoord: (m: MskParts) => { x: number; y: number } | null
  ): HeatmapMatrix => {
    const sampleCount = new Map<string, number>();
    const cellEvents = new Map<string, MoveEvent[]>();

    for (let i = 0; i < n; i++) {
      const coord = getCoord(mskList[i]);
      if (!coord) continue;
      const k = `${coord.x}:${coord.y}`;
      sampleCount.set(k, (sampleCount.get(k) ?? 0) + 1);
    }

    for (const ev of events) {
      const coord = getCoord(ev.mskEnd);
      if (!coord) continue;
      const k = `${coord.x}:${coord.y}`;
      const list = cellEvents.get(k) ?? [];
      list.push(ev);
      cellEvents.set(k, list);
    }

    const cells: HeatmapMatrix['cells'] = [];
    for (let y = 0; y < yLabels.length; y++) {
      for (let x = 0; x < xLabels.length; x++) {
        const k = `${x}:${y}`;
        const totalSamples = sampleCount.get(k) ?? 0;
        const evs = cellEvents.get(k) ?? [];
        const upCount = evs.filter((e) => e.direction === 'up').length;
        const downCount = evs.filter((e) => e.direction === 'down').length;
        const hitRatePct = totalSamples > 0 ? Math.min(100, (evs.length / totalSamples) * 100) : 0;
        const avgSignedPct = evs.length ? evs.reduce((a, b) => a + b.changePct, 0) / evs.length : 0;
        const avgAbsPct = evs.length ? evs.reduce((a, b) => a + b.absChangePct, 0) / evs.length : 0;

        cells.push({
          x,
          y,
          hitRatePct,
          hitCount: evs.length,
          totalSamples,
          avgSignedPct,
          avgAbsPct,
          upCount,
          downCount,
          eventIds: evs.map((e) => e.id),
          label: `${yLabels[y]}, ${xLabels[x]}`,
        });
      }
    }

    return { title, xLabels, yLabels, cells };
  };

  let primaryHeatmap: HeatmapMatrix;
  let secondaryHeatmap: HeatmapMatrix;

  if (isIntraday) {
    const activeHoursSet = new Set<number>();
    for (const m of mskList) activeHoursSet.add(m.hour);
    const activeHours = Array.from(activeHoursSet).sort((a, b) => a - b);
    const hourLabels = activeHours.map((h) => `${String(h).padStart(2, '0')}:00`);
    const activeDaysSet = new Set<number>();
    for (const m of mskList) activeDaysSet.add(m.weekday);
    const activeDays = Array.from(activeDaysSet).sort((a, b) => a - b);
    const dayLabels = activeDays.map((d) => WEEKDAY_SHORT_RU[d]);

    primaryHeatmap = buildHeatmap(
      'Вероятность импульса по часам (МСК) и дням недели',
      hourLabels,
      dayLabels,
      (m) => {
        const x = activeHours.indexOf(m.hour);
        const y = activeDays.indexOf(m.weekday);
        return x >= 0 && y >= 0 ? { x, y } : null;
      }
    );

    const activeMonthsSet = new Set<number>();
    for (const m of mskList) activeMonthsSet.add(m.month);
    const activeMonths = Array.from(activeMonthsSet).sort((a, b) => a - b);
    secondaryHeatmap = buildHeatmap(
      'Распределение импульсов по месяцам и дням недели',
      activeMonths.map((mm) => MONTH_SHORT_RU[mm - 1]),
      dayLabels,
      (m) => {
        const x = activeMonths.indexOf(m.month);
        const y = activeDays.indexOf(m.weekday);
        return x >= 0 && y >= 0 ? { x, y } : null;
      }
    );
  } else {
    const dayCols = Array.from({ length: 31 }, (_, i) => String(i + 1));
    primaryHeatmap = buildHeatmap(
      'Тепловая карта импульсов: Месяц × День месяца',
      dayCols,
      MONTH_SHORT_RU,
      (m) => ({ x: m.day - 1, y: m.month - 1 })
    );

    const yearsSet = new Set<number>();
    for (const m of mskList) yearsSet.add(m.year);
    const years = Array.from(yearsSet).sort((a, b) => a - b);
    secondaryHeatmap = buildHeatmap(
      'Сезонная история по годам: Год × Месяц',
      MONTH_SHORT_RU,
      years.map(String),
      (m) => {
        const y = years.indexOf(m.year);
        return y >= 0 ? { x: m.month - 1, y } : null;
      }
    );
  }

  // Кластеризация событий по близости во времени
  const gapLimit = Math.max(1, Math.round(params.clusterGapBars));
  const minClusterEv = Math.max(2, Math.round(params.minClusterEvents));
  const eventClusters: VolatilityCluster[] = [];

  if (events.length >= minClusterEv) {
    let group: MoveEvent[] = [events[0]];
    const flushGroup = (grp: MoveEvent[]) => {
      if (grp.length < minClusterEv) return;
      const startIndex = grp[0].startIndex;
      const endIndex = grp[grp.length - 1].endIndex;
      const barsCount = Math.max(1, endIndex - startIndex + 1);
      const upCount = grp.filter((e) => e.direction === 'up').length;
      const downCount = grp.filter((e) => e.direction === 'down').length;
      const startPrice = candles[startIndex].open || candles[startIndex].close;
      const endPrice = candles[endIndex].close;
      const netChangePct = startPrice > 0 ? ((endPrice - startPrice) / startPrice) * 100 : 0;
      const cumulativeAbsMovePct = grp.reduce((s, e) => s + e.absChangePct, 0);
      const maxMovePct = Math.max(...grp.map((e) => e.absChangePct));

      let atrSum = 0;
      let peakAtr = 0;
      for (let k = startIndex; k <= endIndex; k++) {
        const v = atrPctSeries[k] ?? 0;
        atrSum += v;
        if (v > peakAtr) peakAtr = v;
      }
      const avgAtrPct = atrSum / barsCount;
      const atrMultiplier = baselineAtrPct > 0 ? avgAtrPct / baselineAtrPct : 1;

      eventClusters.push({
        id: `cl-${eventClusters.length + 1}`,
        kind: 'event_cluster',
        label: `${mskList[startIndex].label} — ${mskList[endIndex].label}`,
        startIndex,
        endIndex,
        startTime: candles[startIndex].time,
        endTime: candles[endIndex].time,
        barsCount,
        eventCount: grp.length,
        upCount,
        downCount,
        netChangePct,
        maxMovePct,
        cumulativeAbsMovePct,
        avgAtrPct,
        peakAtrPct: peakAtr,
        atrMultiplier,
        densityPer10Bars: (grp.length / barsCount) * 10,
        dominantDirection: getDominant(upCount, downCount),
        eventIds: grp.map((e) => e.id),
      });
    };

    for (let i = 1; i < events.length; i++) {
      const prev = group[group.length - 1];
      const curr = events[i];
      if (curr.startIndex - prev.endIndex <= gapLimit) {
        group.push(curr);
      } else {
        flushGroup(group);
        group = [curr];
      }
    }
    flushGroup(group);
  }

  eventClusters.sort((a, b) => b.eventCount - a.eventCount || b.cumulativeAbsMovePct - a.cumulativeAbsMovePct);

  // Режимы повышенной волатильности (непрерывные периоды ATR% >= порога перцентиля)
  const volRegimes: VolatilityCluster[] = [];
  if (n > 5 && atrThresholdPct > 0) {
    let runStart = -1;
    const minRegimeBars = isIntraday ? 5 : 3;

    const flushRegime = (s: number, e: number) => {
      const len = e - s + 1;
      if (len < minRegimeBars) return;
      const innerEvents = events.filter((ev) => ev.endIndex >= s && ev.startIndex <= e);
      const upCount = innerEvents.filter((ev) => ev.direction === 'up').length;
      const downCount = innerEvents.filter((ev) => ev.direction === 'down').length;
      const startPrice = candles[s].open || candles[s].close;
      const endPrice = candles[e].close;
      const netChangePct = startPrice > 0 ? ((endPrice - startPrice) / startPrice) * 100 : 0;
      let atrSum = 0;
      let peakAtr = 0;
      for (let k = s; k <= e; k++) {
        atrSum += atrPctSeries[k];
        if (atrPctSeries[k] > peakAtr) peakAtr = atrPctSeries[k];
      }
      const avgAtrPct = atrSum / len;

      volRegimes.push({
        id: `vr-${volRegimes.length + 1}`,
        kind: 'volatility_regime',
        label: `${mskList[s].label} — ${mskList[e].label}`,
        startIndex: s,
        endIndex: e,
        startTime: candles[s].time,
        endTime: candles[e].time,
        barsCount: len,
        eventCount: innerEvents.length,
        upCount,
        downCount,
        netChangePct,
        maxMovePct: innerEvents.length ? Math.max(...innerEvents.map((ev) => ev.absChangePct)) : 0,
        cumulativeAbsMovePct: innerEvents.reduce((sum, ev) => sum + ev.absChangePct, 0),
        avgAtrPct,
        peakAtrPct: peakAtr,
        atrMultiplier: baselineAtrPct > 0 ? avgAtrPct / baselineAtrPct : 1,
        densityPer10Bars: (innerEvents.length / len) * 10,
        dominantDirection: getDominant(upCount, downCount),
        eventIds: innerEvents.map((ev) => ev.id),
      });
    };

    for (let i = 0; i < n; i++) {
      if (atrPctSeries[i] >= atrThresholdPct) {
        if (runStart === -1) runStart = i;
      } else if (runStart !== -1) {
        // Допускаем короткую передышку в 1 бар без разрыва режима
        if (i + 1 < n && atrPctSeries[i + 1] >= atrThresholdPct) {
          continue;
        }
        flushRegime(runStart, i - 1);
        runStart = -1;
      }
    }
    if (runStart !== -1) flushRegime(runStart, n - 1);
  }

  volRegimes.sort((a, b) => b.peakAtrPct - a.peakAtrPct || b.barsCount - a.barsCount);

  // Покрытие баров кластерами
  const covered = new Set<number>();
  for (const cl of eventClusters) {
    for (let k = cl.startIndex; k <= cl.endIndex; k++) covered.add(k);
  }

  const upEvents = events.filter((e) => e.direction === 'up');
  const downEvents = events.filter((e) => e.direction === 'down');
  const absMoves = events.map((e) => e.absChangePct);

  const dateFrom = n ? mskList[0].label : '';
  const dateTo = n ? mskList[n - 1].label : '';
  const spanMs = n >= 2 ? Date.parse(candles[n - 1].time) - Date.parse(candles[0].time) : 0;
  const yearsSpan = spanMs / (365.25 * 24 * 60 * 60 * 1000);

  return {
    events,
    atrPctSeries,
    atrThresholdPct,
    baselineAtrPct,
    byMonth,
    byWeekday,
    byDayOfMonth,
    byHour,
    byDayRange,
    topWindows,
    primaryHeatmap,
    secondaryHeatmap,
    eventClusters,
    volRegimes,
    isIntraday,
    summary: {
      totalBars: n,
      dateFrom,
      dateTo,
      yearsSpan,
      totalEvents: events.length,
      upEvents: upEvents.length,
      downEvents: downEvents.length,
      hitRatePct: n > 0 ? Math.min(100, (events.length / n) * 100) : 0,
      avgAbsMovePct: absMoves.length ? absMoves.reduce((a, b) => a + b, 0) / absMoves.length : 0,
      medianAbsMovePct: median(absMoves),
      maxUpPct: upEvents.length ? Math.max(...upEvents.map((e) => e.changePct)) : 0,
      maxDownPct: downEvents.length ? Math.min(...downEvents.map((e) => e.changePct)) : 0,
      avgAtrPct: baselineAtrPct,
      atrThresholdPct,
      eventClusterCount: eventClusters.length,
      volRegimeCount: volRegimes.length,
      clusterCoveragePct: n > 0 ? (covered.size / n) * 100 : 0,
      strongestWindow: topWindows[0] ?? null,
    },
  };
}

export function formatPct(val: number, withSign = true): string {
  const fixed = Math.abs(val).toFixed(2);
  if (!withSign) return `${fixed}%`;
  if (val > 0) return `+${fixed}%`;
  if (val < 0) return `-${fixed}%`;
  return `0.00%`;
}

export function formatPrice(val: number): string {
  if (!Number.isFinite(val)) return '—';
  if (val >= 10000) return val.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
  if (val >= 100) return val.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (val >= 1) return val.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return val.toLocaleString('ru-RU', { minimumFractionDigits: 4, maximumFractionDigits: 6 });
}

export function formatVolume(val: number): string {
  if (!Number.isFinite(val) || val === 0) return '0';
  if (val >= 1e9) return `${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `${(val / 1e6).toFixed(2)}M`;
  if (val >= 1e3) return `${(val / 1e3).toFixed(1)}K`;
  return String(Math.round(val));
}
