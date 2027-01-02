import { MONTH_SHORT_RU, extractMskParts, median } from './analytics';
import type {
  Candle,
  DirectionFilter,
  YearOutcome,
  YearlyPattern,
  YearlyScanParams,
} from '../types/market';

export interface DailyBar {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  doy: number; // 0..364 (нормализованный день года без 29 фев для точного выравнивания)
  utcDayNum: number; // Math.floor(Date.UTC(y, m-1, d) / DAY_MS)
  time: string;
  dateLabel: string; // DD.MM.YYYY
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  sourceStartIndex: number;
  sourceEndIndex: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH_DAYS_STD = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const MONTH_PREFIX_STD = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];

export function monthDayToDoy(month: number, day: number): number {
  const m = Math.max(1, Math.min(12, Math.round(month)));
  const maxD = MONTH_DAYS_STD[m - 1];
  const d = Math.max(1, Math.min(maxD, Math.round(day)));
  return MONTH_PREFIX_STD[m - 1] + (d - 1);
}

export function doyToMonthDay(rawDoy: number): { month: number; day: number } {
  const doy = ((rawDoy % 365) + 365) % 365;
  for (let m = 11; m >= 0; m--) {
    if (doy >= MONTH_PREFIX_STD[m]) {
      return { month: m + 1, day: doy - MONTH_PREFIX_STD[m] + 1 };
    }
  }
  return { month: 1, day: 1 };
}

export function formatMonthDayRu(month: number, day: number): string {
  const label = MONTH_SHORT_RU[Math.max(0, Math.min(11, month - 1))] ?? '';
  return `${day} ${label.toLowerCase()}`;
}

export function getMaxDayForMonth(month: number): number {
  return MONTH_DAYS_STD[Math.max(0, Math.min(11, month - 1))] ?? 31;
}

export function aggregateToDaily(candles: Candle[]): DailyBar[] {
  if (candles.length === 0) return [];
  const map = new Map<string, DailyBar>();

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const m = extractMskParts(c.time, false);
    const key = m.dateKey;
    const clampedDay = m.month === 2 && m.day === 29 ? 28 : m.day;
    const doy = monthDayToDoy(m.month, clampedDay);
    const utcDayNum = Math.floor(Date.UTC(m.year, m.month - 1, m.day) / DAY_MS);

    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        year: m.year,
        month: m.month,
        day: m.day,
        doy,
        utcDayNum,
        time: c.time,
        dateLabel: m.label,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
        sourceStartIndex: i,
        sourceEndIndex: i,
      });
    } else {
      existing.high = Math.max(existing.high, c.high);
      existing.low = Math.min(existing.low, c.low);
      existing.close = c.close;
      existing.volume += c.volume;
      existing.sourceEndIndex = i;
    }
  }

  return Array.from(map.values()).sort((a, b) => a.utcDayNum - b.utcDayNum);
}

/**
 * Бинарный поиск индекса бара в dailyBars с ближайшим utcDayNum >= target (или <= target)
 */
function findBarAtOrAfter(bars: DailyBar[], targetDayNum: number, maxDriftDays: number): number {
  let lo = 0;
  let hi = bars.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].utcDayNum >= targetDayNum) {
      ans = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  if (ans !== -1 && bars[ans].utcDayNum - targetDayNum <= maxDriftDays) {
    return ans;
  }
  return -1;
}

function findBarAtOrBefore(bars: DailyBar[], targetDayNum: number, maxDriftDays: number): number {
  let lo = 0;
  let hi = bars.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].utcDayNum <= targetDayNum) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (ans !== -1 && targetDayNum - bars[ans].utcDayNum <= maxDriftDays) {
    return ans;
  }
  return -1;
}

export function computeAvailableYears(dailyBars: DailyBar[]): number[] {
  const yearsSet = new Set<number>();
  for (const b of dailyBars) yearsSet.add(b.year);
  return Array.from(yearsSet).sort((a, b) => a - b);
}

/**
 * Автоматически ограничивает требование «Мин. лет» реальной глубиной данных,
 * чтобы молодые фьючерсы (например, Какао с 2024 г.) не возвращали 0 окон.
 */
export function resolveEffectiveMinYears(
  requestedMinYears: number,
  availableYearsCount: number
): number {
  if (availableYearsCount <= 1) return 2;
  if (requestedMinYears <= 0) {
    // Режим «Авто»
    if (availableYearsCount >= 10) return 7;
    if (availableYearsCount >= 5) return Math.min(4, availableYearsCount - 1);
    return 2;
  }
  if (requestedMinYears > availableYearsCount) {
    // Если запросили больше лет, чем есть в базе, берём максимум полных пар (для 2–3 лет -> 2)
    return availableYearsCount <= 3 ? 2 : Math.max(2, availableYearsCount - 1);
  }
  return Math.max(2, requestedMinYears);
}

export function evaluateDateWindow(
  dailyBars: DailyBar[],
  startMonth: number,
  startDay: number,
  endMonth: number,
  endDay: number,
  thresholdPct: number,
  direction: 'up' | 'down',
  includeCurves = true
): YearlyPattern | null {
  if (dailyBars.length < 10) return null;

  const sDoy = monthDayToDoy(startMonth, startDay);
  const eDoy = monthDayToDoy(endMonth, endDay);
  const wrapsYear = eDoy <= sDoy;
  const durationDays = wrapsYear ? 365 - sDoy + eDoy : eDoy - sDoy;
  if (durationDays < 1) return null;

  const years = computeAvailableYears(dailyBars);
  const yearResults: YearOutcome[] = [];

  for (const year of years) {
    const clampedStartDay =
      startMonth === 2 && startDay === 29 && !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0))
        ? 28
        : startDay;
    const endYear = wrapsYear ? year + 1 : year;
    const clampedEndDay =
      endMonth === 2 && endDay === 29 && !(endYear % 4 === 0 && (endYear % 100 !== 0 || endYear % 400 === 0))
        ? 28
        : endDay;

    const targetStart = Math.floor(Date.UTC(year, startMonth - 1, clampedStartDay) / DAY_MS);
    const targetEnd = Math.floor(Date.UTC(endYear, endMonth - 1, clampedEndDay) / DAY_MS);

    // Для входа ищем ближайший торговый день вперёд (макс 6 дн на случай новогодних праздников)
    let entryIdx = findBarAtOrAfter(dailyBars, targetStart, 6);
    if (entryIdx === -1) {
      entryIdx = findBarAtOrBefore(dailyBars, targetStart, 5);
    }
    // Для выхода — ближайший торговый день назад (или вперёд при праздниках)
    let exitIdx = findBarAtOrBefore(dailyBars, targetEnd, 6);
    if (exitIdx === -1) {
      exitIdx = findBarAtOrAfter(dailyBars, targetEnd, 5);
    }

    if (entryIdx === -1 || exitIdx === -1 || exitIdx <= entryIdx) continue;

    // Отсеиваем явно неполные окна (например, конец текущего года без выхода)
    const actualSpan = dailyBars[exitIdx].utcDayNum - dailyBars[entryIdx].utcDayNum;
    if (actualSpan < Math.max(1, durationDays * 0.55)) continue;

    const entryBar = dailyBars[entryIdx];
    const exitBar = dailyBars[exitIdx];
    const entryPrice = entryBar.close;
    const exitPrice = exitBar.close;
    if (entryPrice <= 0) continue;

    const returnPct = ((exitPrice - entryPrice) / entryPrice) * 100;

    let maxHigh = entryPrice;
    let minLow = entryPrice;
    for (let k = entryIdx + 1; k <= exitIdx; k++) {
      if (dailyBars[k].high > maxHigh) maxHigh = dailyBars[k].high;
      if (dailyBars[k].low < minLow) minLow = dailyBars[k].low;
    }

    let mfePct = 0;
    let maePct = 0;
    if (direction === 'up') {
      mfePct = Math.max(0, ((maxHigh - entryPrice) / entryPrice) * 100);
      maePct = Math.min(0, ((minLow - entryPrice) / entryPrice) * 100);
    } else {
      mfePct = Math.max(0, ((entryPrice - minLow) / entryPrice) * 100);
      maePct = Math.min(0, ((entryPrice - maxHigh) / entryPrice) * 100);
    }

    const matchedThreshold =
      direction === 'up' ? returnPct >= thresholdPct : returnPct <= -thresholdPct;
    const isDirectionPositive = direction === 'up' ? returnPct > 0 : returnPct < 0;

    const curve: Array<{ dayOffset: number; pct: number }> = [];
    if (includeCurves) {
      for (let k = entryIdx; k <= exitIdx; k++) {
        curve.push({
          dayOffset: dailyBars[k].utcDayNum - entryBar.utcDayNum,
          pct: Number((((dailyBars[k].close - entryPrice) / entryPrice) * 100).toFixed(2)),
        });
      }
    }

    yearResults.push({
      year,
      entryTime: entryBar.time,
      exitTime: exitBar.time,
      entryDateLabel: entryBar.dateLabel,
      exitDateLabel: exitBar.dateLabel,
      entryIndex: entryBar.sourceStartIndex,
      exitIndex: exitBar.sourceEndIndex,
      entryPrice,
      exitPrice,
      returnPct,
      mfePct,
      maePct,
      matchedThreshold,
      isDirectionPositive,
      curve,
    });
  }

  if (yearResults.length === 0) return null;

  const yearsTotal = yearResults.length;
  const yearsMatched = yearResults.filter((r) => r.matchedThreshold).length;
  const yearsPositiveDir = yearResults.filter((r) => r.isDirectionPositive).length;
  const returns = yearResults.map((r) => r.returnPct);
  const mfes = yearResults.map((r) => r.mfePct);
  const maes = yearResults.map((r) => r.maePct);

  const avgReturnPct = returns.reduce((a, b) => a + b, 0) / yearsTotal;
  const medianReturnPct = median(returns);
  const avgMfePct = mfes.reduce((a, b) => a + b, 0) / yearsTotal;
  const maxMfePct = Math.max(...mfes);
  const avgMaePct = maes.reduce((a, b) => a + b, 0) / yearsTotal;
  const worstMaePct = Math.min(...maes);

  const minReturnPct = Math.min(...returns);
  const maxReturnPct = Math.max(...returns);

  const bestObj = yearResults.reduce((best, r) =>
    direction === 'up'
      ? r.returnPct > best.returnPct ? r : best
      : r.returnPct < best.returnPct ? r : best
  );
  const worstObj = yearResults.reduce((worst, r) =>
    direction === 'up'
      ? r.returnPct < worst.returnPct ? r : worst
      : r.returnPct > worst.returnPct ? r : worst
  );

  const absAvgDirRet = direction === 'up' ? avgReturnPct : -avgReturnPct;
  const absAvgMae = Math.abs(avgMaePct);
  const profitToMaeRatio = absAvgMae > 0.05 ? Math.max(0, absAvgDirRet / absAvgMae) : absAvgDirRet > 0 ? 9.9 : 0;

  const pctAt = (values: number[], p: number): number => {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const idx = Math.max(0, Math.min(sorted.length - 1, (sorted.length - 1) * p));
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    if (lo === hi) return sorted[lo];
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
  };

  // База для расчёта SL/TP: приоритет успешным годам, чтобы единичный форс-мажор не ломал ориентир
  const matchedYears = yearResults.filter((r) => r.matchedThreshold);
  const positiveYears = yearResults.filter((r) => r.isDirectionPositive);
  const refYears =
    matchedYears.length >= 2
      ? matchedYears
      : positiveYears.length >= 1
      ? positiveYears
      : yearResults;

  const refAbsMaes = refYears.map((r) => Math.abs(r.maePct));
  const refMfes = refYears.map((r) => r.mfePct);
  const refDirReturns = refYears.map((r) => (direction === 'up' ? r.returnPct : -r.returnPct));

  // SL: 75-й перцентиль просадки успешных лет с запасом 15% + мин. отступ 0.25%
  const baseSl = pctAt(refAbsMaes, 0.75) * 1.15 + 0.25;
  const slFloor = Math.max(0.5, thresholdPct * 0.4);
  const slCap = Math.min(35, Math.max(Math.abs(worstMaePct) * 1.15 + 0.3, thresholdPct * 1.5, 2));
  const slAbs = Math.max(slFloor, Math.min(slCap, baseSl));
  const recommendedSlPct = -Number(slAbs.toFixed(2));

  // TP: реалистичная цель между 40-м перцентилем лучшего пика и медианой закрытия (не ниже порога)
  const p40Mfe = pctAt(refMfes, 0.4);
  const medDirRet = median(refDirReturns);
  const blendedTp = medDirRet > 0 ? p40Mfe * 0.65 + medDirRet * 0.35 : p40Mfe;
  const recommendedTpPct = Number(Math.max(thresholdPct, 0.5, blendedTp).toFixed(2));

  const riskRewardRatio = slAbs > 0.01 ? Number((recommendedTpPct / slAbs).toFixed(2)) : 0;

  return {
    id: `yp-${direction}-${startMonth}-${startDay}-${endMonth}-${endDay}`,
    startMonth,
    startDay,
    endMonth,
    endDay,
    durationDays,
    label: `${formatMonthDayRu(startMonth, startDay)} — ${formatMonthDayRu(endMonth, endDay)}`,
    direction,
    yearsTotal,
    yearsMatched,
    yearsPositiveDir,
    hitRatePct: (yearsMatched / yearsTotal) * 100,
    positiveRatePct: (yearsPositiveDir / yearsTotal) * 100,
    avgReturnPct,
    medianReturnPct,
    avgMfePct,
    maxMfePct,
    avgMaePct,
    worstMaePct,
    minReturnPct,
    maxReturnPct,
    bestYear: bestObj.year,
    worstYear: worstObj.year,
    profitToMaeRatio,
    recommendedSlPct,
    recommendedTpPct,
    riskRewardRatio,
    yearResults,
  };
}

function circularIntervalOverlapRatio(
  s1: number,
  d1: number,
  s2: number,
  d2: number
): number {
  // Быстрый расчёт пересечения двух календарных интервалов на круге 0..364
  // Используем длину в днях (>=1), чтобы соседние 1-дневные окна (Пн→Вт и Вт→Ср) не считались копиями
  const len1 = Math.max(1, Math.min(365, d1));
  const len2 = Math.max(1, Math.min(365, d2));
  const segs = (s: number, len: number): Array<[number, number]> => {
    const start = ((s % 365) + 365) % 365;
    const end = start + len;
    if (end <= 365) return [[start, end]];
    return [
      [start, 365],
      [0, end - 365],
    ];
  };
  let inter = 0;
  for (const [a0, a1] of segs(s1, len1)) {
    for (const [b0, b1] of segs(s2, len2)) {
      const lo = Math.max(a0, b0);
      const hi = Math.min(a1, b1);
      if (hi > lo) inter += hi - lo;
    }
  }
  const minSize = Math.min(len1, len2);
  return minSize > 0 ? inter / minSize : 0;
}

function windowOverlap(a: YearlyPattern, b: YearlyPattern): number {
  if (a.direction !== b.direction) return 0;
  return circularIntervalOverlapRatio(
    monthDayToDoy(a.startMonth, a.startDay),
    a.durationDays,
    monthDayToDoy(b.startMonth, b.startDay),
    b.durationDays
  );
}

/**
 * Быстрый автопоиск всех календарных окон год-к-году с предрасчитанной дневной матрицей цен
 */
export function scanYearlyPatterns(
  dailyBars: DailyBar[],
  scanParams: YearlyScanParams,
  thresholdPct: number,
  directionFilter: DirectionFilter
): YearlyPattern[] {
  const years = computeAvailableYears(dailyBars);
  const minYears = resolveEffectiveMinYears(scanParams.minYears, years.length);
  if (years.length < minYears || dailyBars.length < 30) return [];

  const minDur = Math.max(1, Math.min(180, Math.round(scanParams.minDurationDays)));
  const maxDur = Math.max(minDur, Math.min(180, Math.round(scanParams.maxDurationDays)));
  const minHitRate = Math.max(0, Math.min(100, scanParams.minHitRatePct));

  // Строим таблицу close[yearIdx][doy] с прямым заполнением пропущенных выходных (вперёд до 5 дней)
  const yearCount = years.length;
  const yearToIdx = new Map<number, number>();
  years.forEach((y, i) => yearToIdx.set(y, i));

  // Двумерный плоский массив цен закрытия по (year, doy) для мгновенного перебора O(1)
  const closeGrid = new Float64Array(yearCount * 365).fill(NaN);
  // Для учёта переходов через год объединим все годы в единую ленту длины yearCount*365
  const byDayNum = new Map<number, number>();
  for (const b of dailyBars) {
    byDayNum.set(b.utcDayNum, b.close);
  }

  for (let yi = 0; yi < yearCount; yi++) {
    const year = years[yi];
    for (let doy = 0; doy < 365; doy++) {
      const { month, day } = doyToMonthDay(doy);
      const dayNum = Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
      let price = byDayNum.get(dayNum);
      if (price === undefined) {
        // Ищем ближайший торговый день назад (до 5 дней — выходные/праздники)
        for (let drift = 1; drift <= 5; drift++) {
          const prev = byDayNum.get(dayNum - drift);
          if (prev !== undefined) {
            price = prev;
            break;
          }
        }
        if (price === undefined) {
          for (let drift = 1; drift <= 5; drift++) {
            const nxt = byDayNum.get(dayNum + drift);
            if (nxt !== undefined) {
              price = nxt;
              break;
            }
          }
        }
      }
      if (price !== undefined && price > 0) {
        closeGrid[yi * 365 + doy] = price;
      }
    }
  }

  // Адаптивный шаг перебора: короткие окна 1–5 дн. проверяем всегда с шагом 1
  const durSpan = maxDur - minDur + 1;
  const durStep = durSpan > 80 ? 3 : durSpan > 35 ? 2 : 1;
  const startStep = durSpan > 100 ? 2 : 1;
  const durationSet = new Set<number>();
  for (let d = minDur; d <= Math.min(maxDur, 5); d++) {
    durationSet.add(d);
  }
  for (let d = minDur; d <= maxDur; d += durStep) {
    durationSet.add(d);
  }
  const durations = Array.from(durationSet).sort((a, b) => a - b);

  const directions: Array<'up' | 'down'> =
    directionFilter === 'both' ? ['up', 'down'] : [directionFilter];

  interface Candidate {
    sDoy: number;
    dur: number;
    direction: 'up' | 'down';
    total: number;
    matched: number;
    hitRate: number;
    avgRet: number;
  }

  const candidates: Candidate[] = [];

  for (const dir of directions) {
    for (let sDoy = 0; sDoy < 365; sDoy += startStep) {
      for (const dur of durations) {
        const eDoy = (sDoy + dur) % 365;
        const wraps = sDoy + dur >= 365;

        let total = 0;
        let matched = 0;
        let sumRet = 0;

        for (let yi = 0; yi < yearCount; yi++) {
          const entry = closeGrid[yi * 365 + sDoy];
          if (Number.isNaN(entry)) continue;

          let exit = NaN;
          if (!wraps) {
            exit = closeGrid[yi * 365 + eDoy];
          } else {
            // Переход на следующий год
            if (yi + 1 < yearCount && years[yi + 1] === years[yi] + 1) {
              exit = closeGrid[(yi + 1) * 365 + eDoy];
            }
          }
          if (Number.isNaN(exit)) continue;

          const ret = ((exit - entry) / entry) * 100;
          total++;
          sumRet += ret;
          if (dir === 'up' ? ret >= thresholdPct : ret <= -thresholdPct) {
            matched++;
          }
        }

        if (total < minYears || matched === 0) continue;
        const hitRate = (matched / total) * 100;
        if (hitRate < minHitRate) continue;

        candidates.push({
          sDoy,
          dur,
          direction: dir,
          total,
          matched,
          hitRate,
          avgRet: sumRet / total,
        });
      }
    }
  }

  // Сортируем кандидатов по надёжности (hitRate), количеству совпадений и средней доходности в целевую сторону
  candidates.sort((a, b) => {
    if (Math.abs(b.hitRate - a.hitRate) > 0.01) return b.hitRate - a.hitRate;
    if (b.matched !== a.matched) return b.matched - a.matched;
    const aDirRet = a.direction === 'up' ? a.avgRet : -a.avgRet;
    const bDirRet = b.direction === 'up' ? b.avgRet : -b.avgRet;
    return bDirRet - aDirRet;
  });

  // Дедуплицируем прямо во время перебора кандидатов, чтобы одно сильное движение
  // с десятками сдвигов на 1–2 дня не вытесняло остальные периоды года
  const results: YearlyPattern[] = [];
  const acceptedMeta: Array<{ sDoy: number; dur: number; direction: 'up' | 'down' }> = [];
  const maxEvalCount = scanParams.deduplicate ? Math.min(candidates.length, 4000) : Math.min(candidates.length, 80);

  for (let i = 0; i < maxEvalCount; i++) {
    const c = candidates[i];
    if (scanParams.deduplicate) {
      const overlapsFast = acceptedMeta.some(
        (m) =>
          m.direction === c.direction &&
          circularIntervalOverlapRatio(m.sDoy, m.dur, c.sDoy, c.dur) > 0.45
      );
      if (overlapsFast) continue;
    }

    const startMd = doyToMonthDay(c.sDoy);
    const endMd = doyToMonthDay(c.sDoy + c.dur);
    const full = evaluateDateWindow(
      dailyBars,
      startMd.month,
      startMd.day,
      endMd.month,
      endMd.day,
      thresholdPct,
      c.direction,
      false
    );
    if (!full) continue;
    if (full.yearsTotal < minYears || full.hitRatePct < minHitRate) continue;

    if (scanParams.deduplicate) {
      const overlapsExisting = results.some((existing) => windowOverlap(existing, full) > 0.45);
      if (overlapsExisting) continue;
    }

    results.push(full);
    acceptedMeta.push({ sDoy: c.sDoy, dur: c.dur, direction: c.direction });
    if (results.length >= 60) break;
  }

  return results.sort((a, b) => {
    if (Math.abs(b.hitRatePct - a.hitRatePct) > 0.01) return b.hitRatePct - a.hitRatePct;
    if (b.yearsMatched !== a.yearsMatched) return b.yearsMatched - a.yearsMatched;
    const aScore = a.direction === 'up' ? a.avgReturnPct : -a.avgReturnPct;
    const bScore = b.direction === 'up' ? b.avgReturnPct : -b.avgReturnPct;
    return bScore - aScore;
  });
}
