import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts';
import { ArrowUpRight, Bookmark, BookmarkCheck, Calendar, ChevronDown, ChevronUp, Download } from 'lucide-react';
import { MONTH_NAMES_RU, formatPct, formatPrice } from '../lib/analytics';
import { exportYearOutcomesCsv } from '../lib/csv';
import {
  computeAvailableYears,
  evaluateDateWindow,
  getMaxDayForMonth,
  resolveEffectiveMinYears,
} from '../lib/yearlySeasonality';
import type { DailyBar } from '../lib/yearlySeasonality';
import type {
  DirectionFilter,
  HighlightFocus,
  StitchMeta,
  YearlyPattern,
  YearlyScanParams,
} from '../types/market';

interface YearlyPatternsViewProps {
  ticker: string;
  dailyBars: DailyBar[];
  patterns: YearlyPattern[];
  scanParams: YearlyScanParams;
  onScanParamsChange: (next: YearlyScanParams) => void;
  thresholdPct: number;
  direction: DirectionFilter;
  stitchMeta: StitchMeta | null;
  onFocusOnChart: (focus: HighlightFocus) => void;
  onToast: (msg: string) => void;
  savedPlanKeys: Set<string>;
  onToggleSavePattern: (pattern: YearlyPattern) => void;
  onSaveAllPatterns: (patterns: YearlyPattern[]) => void;
}

const DURATION_PRESETS = [
  { label: '1–7 дн', min: 1, max: 7 },
  { label: '1–2 нед', min: 5, max: 14 },
  { label: '2–6 нед', min: 14, max: 45 },
  { label: '1–3 мес', min: 25, max: 95 },
  { label: 'Все (1–95 дн)', min: 1, max: 95 },
];

function buildPlainSummary(ticker: string, p: YearlyPattern, thresholdPct: number): string {
  const years = p.yearResults.map((y) => y.year);
  const yearRange =
    years.length === 1
      ? `в ${years[0]} году`
      : years.length === 2
      ? `в ${years[0]} и ${years[1]} гг.`
      : `за ${years[0]}–${years[years.length - 1]} гг.`;
  const moveWord = p.direction === 'up' ? 'росла' : 'падала';
  const dirPct = Math.abs(p.avgReturnPct).toFixed(1);
  const sign = p.direction === 'up' ? '+' : '−';
  const slTpText = ` Ориентир: Stop Loss ${p.recommendedSlPct.toFixed(1)}%, Take Profit +${p.recommendedTpPct.toFixed(1)}% (R/R ${p.riskRewardRatio.toFixed(2)}×).`;
  const sampleNote =
    p.yearsTotal <= 2
      ? ' В истории пока мало лет — воспринимайте как наблюдение, а не гарантию.'
      : '';
  return `${ticker}: ${yearRange} с ${p.label.replace(' — ', ' по ')} цена ${moveWord} минимум на ${thresholdPct.toFixed(1)}% в ${p.yearsMatched} из ${p.yearsTotal} лет (${p.hitRatePct.toFixed(0)}%). В среднем получалось ${sign}${dirPct}%.${slTpText}${sampleNote}`;
}

const YearlyOverlayChart: React.FC<{
  pattern: YearlyPattern;
  thresholdPct: number;
}> = ({ pattern, thresholdPct }) => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current);
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(ref.current);

    const maxDay = Math.max(
      pattern.durationDays,
      ...pattern.yearResults.flatMap((yr) => yr.curve.map((pt) => pt.dayOffset)),
      1
    );
    const xDays = Array.from({ length: maxDay + 1 }, (_, i) => i);

    const interpolateCurve = (curve: Array<{ dayOffset: number; pct: number }>): Array<number | null> => {
      if (curve.length === 0) return xDays.map(() => null);
      const map = new Map<number, number>();
      for (const pt of curve) map.set(pt.dayOffset, pt.pct);
      const out: Array<number | null> = [];
      let lastVal: number | null = 0;
      const maxCurveDay = curve[curve.length - 1].dayOffset;
      for (let d = 0; d <= maxDay; d++) {
        if (d > maxCurveDay) {
          out.push(null);
          continue;
        }
        if (map.has(d)) lastVal = map.get(d)!;
        out.push(lastVal);
      }
      return out;
    };

    const interpolated = pattern.yearResults.map((yr) => ({
      year: yr.year,
      matched: yr.matchedThreshold,
      values: interpolateCurve(yr.curve),
    }));

    const avgCurve: Array<number | null> = xDays.map((_, d) => {
      const vals = interpolated
        .map((item) => item.values[d])
        .filter((v): v is number => v !== null);
      if (!vals.length) return null;
      return Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2));
    });

    const targetVal = pattern.direction === 'up' ? thresholdPct : -thresholdPct;

    const series: echarts.SeriesOption[] = [
      ...interpolated.map((item) => ({
        name: String(item.year),
        type: 'line' as const,
        data: item.values,
        showSymbol: false,
        smooth: false,
        lineStyle: {
          width: 1,
          color: item.matched
            ? pattern.direction === 'up'
              ? 'rgba(16, 185, 129, 0.35)'
              : 'rgba(239, 68, 68, 0.35)'
            : 'rgba(148, 163, 184, 0.25)',
        },
        emphasis: {
          lineStyle: { width: 2.2, opacity: 1 },
        },
      })),
      {
        name: 'Средняя траектория',
        type: 'line',
        data: avgCurve,
        showSymbol: false,
        z: 10,
        lineStyle: {
          width: 2.5,
          color: '#F59E0B',
        },
        markLine: {
          silent: true,
          symbol: 'none',
          lineStyle: {
            color: pattern.direction === 'up' ? '#10B981' : '#EF4444',
            type: 'dashed',
            width: 1.2,
          },
          label: {
            show: true,
            position: 'insideEndTop',
            color: pattern.direction === 'up' ? '#10B981' : '#EF4444',
            fontFamily: 'JetBrains Mono, monospace',
            fontSize: 10,
            formatter: `Цель ${formatPct(targetVal)}`,
          },
          data: [{ yAxis: targetVal }, { yAxis: 0, lineStyle: { color: '#334155', type: 'solid', width: 1 }, label: { show: false } }],
        },
      },
    ];

    chart.setOption({
      animation: false,
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(15, 23, 42, 0.96)',
        borderColor: '#334155',
        borderWidth: 1,
        textStyle: { color: '#E2E8F0', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' },
        formatter: (raw: unknown) => {
          const list = (Array.isArray(raw) ? raw : []) as Array<{ seriesName?: string; value?: number | null; color?: string; axisValueLabel?: string }>;
          if (!list.length) return '';
          const day = list[0].axisValueLabel ?? '0';
          const lines = [`<div style="color:#94A3B8;margin-bottom:4px">День ${day} от входа</div>`];
          const avgEntry = list.find((l) => l.seriesName === 'Средняя траектория');
          if (avgEntry && typeof avgEntry.value === 'number') {
            lines.push(`<div style="color:#F59E0B;font-weight:600;margin-bottom:3px">Средняя: ${formatPct(avgEntry.value)}</div>`);
          }
          for (const item of list) {
            if (item.seriesName === 'Средняя траектория' || typeof item.value !== 'number') continue;
            lines.push(
              `<div style="display:flex;justify-content:space-between;gap:14px"><span>${item.seriesName}</span><span style="color:${item.value >= 0 ? '#10B981' : '#EF4444'}">${formatPct(item.value)}</span></div>`
            );
          }
          return lines.join('');
        },
      },
      grid: { left: 46, right: 18, top: 20, bottom: 28 },
      xAxis: {
        type: 'category',
        data: xDays,
        axisLine: { lineStyle: { color: '#1F2937' } },
        axisLabel: {
          color: '#64748B',
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 10,
          formatter: (v: string) => `${v}д`,
        },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: 'rgba(31, 41, 55, 0.65)' } },
        axisLabel: {
          color: '#94A3B8',
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 10,
          formatter: (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(0)}%`,
        },
      },
      series,
    });

    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [pattern, thresholdPct]);

  return <div ref={ref} className="h-[240px] w-full" />;
};

const YearlyReturnBarsChart: React.FC<{
  pattern: YearlyPattern;
  thresholdPct: number;
}> = ({ pattern, thresholdPct }) => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current);
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(ref.current);

    const targetVal = pattern.direction === 'up' ? thresholdPct : -thresholdPct;

    chart.setOption({
      animation: false,
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: 'rgba(15, 23, 42, 0.96)',
        borderColor: '#334155',
        borderWidth: 1,
        textStyle: { color: '#E2E8F0', fontSize: 12, fontFamily: 'Manrope, sans-serif' },
        formatter: (raw: unknown) => {
          const arr = Array.isArray(raw) ? raw : [];
          const idx = (arr[0] as { dataIndex?: number })?.dataIndex ?? 0;
          const yr = pattern.yearResults[idx];
          if (!yr) return '';
          return [
            `<div style="font-weight:600;margin-bottom:4px">${yr.year}: ${yr.entryDateLabel} → ${yr.exitDateLabel}</div>`,
            `<div style="font-family:'JetBrains Mono',monospace;font-size:11px;display:grid;grid-template-columns:auto auto;gap:2px 14px">`,
            `<span style="color:#94A3B8">Итог</span><span style="text-align:right;color:${yr.returnPct >= 0 ? '#10B981' : '#EF4444'};font-weight:600">${formatPct(yr.returnPct)}</span>`,
            `<span style="color:#94A3B8">Макс. ход (MFE)</span><span style="text-align:right;color:#10B981">+${yr.mfePct.toFixed(2)}%</span>`,
            `<span style="color:#94A3B8">Просадка (MAE)</span><span style="text-align:right;color:#EF4444">${yr.maePct.toFixed(2)}%</span>`,
            `</div>`,
          ].join('');
        },
      },
      grid: { left: 46, right: 18, top: 20, bottom: 28 },
      xAxis: {
        type: 'category',
        data: pattern.yearResults.map((r) => String(r.year)),
        axisLine: { lineStyle: { color: '#1F2937' } },
        axisLabel: { color: '#94A3B8', fontFamily: 'JetBrains Mono, monospace', fontSize: 10 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: 'rgba(31, 41, 55, 0.65)' } },
        axisLabel: {
          color: '#94A3B8',
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 10,
          formatter: (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(0)}%`,
        },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 32,
          data: pattern.yearResults.map((r) => ({
            value: Number(r.returnPct.toFixed(2)),
            itemStyle: {
              color: r.matchedThreshold
                ? pattern.direction === 'up'
                  ? '#10B981'
                  : '#EF4444'
                : r.isDirectionPositive
                  ? '#64748B'
                  : 'rgba(239, 68, 68, 0.45)',
              borderRadius: r.returnPct >= 0 ? [2, 2, 0, 0] : [0, 0, 2, 2],
            },
          })),
          markLine: {
            silent: true,
            symbol: 'none',
            lineStyle: { color: '#F59E0B', type: 'dashed', width: 1.2 },
            label: {
              show: true,
              position: 'insideEndTop',
              color: '#F59E0B',
              fontFamily: 'JetBrains Mono, monospace',
              fontSize: 10,
              formatter: formatPct(targetVal),
            },
            data: [{ yAxis: targetVal }],
          },
        },
      ],
    });

    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [pattern, thresholdPct]);

  return <div ref={ref} className="h-[240px] w-full" />;
};

export const YearlyPatternsView: React.FC<YearlyPatternsViewProps> = ({
  ticker,
  dailyBars,
  patterns,
  scanParams,
  onScanParamsChange,
  thresholdPct,
  direction,
  stitchMeta,
  onFocusOnChart,
  onToast,
  savedPlanKeys,
  onToggleSavePattern,
  onSaveAllPatterns,
}) => {
  const isPatternSaved = (p: YearlyPattern) =>
    savedPlanKeys.has(
      `${ticker}|${p.direction}|${p.startMonth}-${p.startDay}|${p.endMonth}-${p.endDay}|${thresholdPct.toFixed(1)}`
    );
  const [selectedPatternId, setSelectedPatternId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(() => new Set());
  const [manualActive, setManualActive] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualDir, setManualDir] = useState<'up' | 'down'>(direction === 'down' ? 'down' : 'up');
  const detailRef = useRef<HTMLDivElement>(null);

  // При смене тикера сбрасываем выбор на лучшее автоматически найденное окно
  useEffect(() => {
    setSelectedPatternId(null);
    setCheckedIds(new Set());
    setManualActive(false);
  }, [ticker]);

  // Синхронизируем отмеченные чекбоксы со списком актуальных периодов
  useEffect(() => {
    setCheckedIds((prev) => {
      if (prev.size === 0) return prev;
      const valid = new Set(patterns.map((p) => p.id));
      const next = new Set<string>();
      for (const id of prev) {
        if (valid.has(id)) next.add(id);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [patterns]);

  const toggleCheck = (id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allChecked = patterns.length > 0 && patterns.every((p) => checkedIds.has(p.id));
  const checkedPatterns = useMemo(
    () => patterns.filter((p) => checkedIds.has(p.id)),
    [patterns, checkedIds]
  );

  const toggleCheckAll = () => {
    if (allChecked) {
      setCheckedIds(new Set());
    } else {
      setCheckedIds(new Set(patterns.map((p) => p.id)));
    }
  };

  const availableYears = useMemo(() => computeAvailableYears(dailyBars), [dailyBars]);
  const effectiveMinYears = useMemo(
    () => resolveEffectiveMinYears(scanParams.minYears, availableYears.length),
    [scanParams.minYears, availableYears.length]
  );
  const minYearsAutoAdjusted =
    scanParams.minYears > 0 && scanParams.minYears > availableYears.length && availableYears.length >= 2;
  const firstDateLabel = dailyBars[0]?.dateLabel ?? '';

  // Ручная проверка диапазона (раскрывается только по желанию пользователя)
  const manualPattern = useMemo(() => {
    if (!manualOpen && !manualActive) return null;
    const dir: 'up' | 'down' = direction === 'both' ? manualDir : direction;
    return evaluateDateWindow(
      dailyBars,
      scanParams.manualStartMonth,
      scanParams.manualStartDay,
      scanParams.manualEndMonth,
      scanParams.manualEndDay,
      thresholdPct,
      dir,
      true
    );
  }, [
    manualOpen,
    manualActive,
    dailyBars,
    scanParams.manualStartMonth,
    scanParams.manualStartDay,
    scanParams.manualEndMonth,
    scanParams.manualEndDay,
    thresholdPct,
    direction,
    manualDir,
  ]);

  // Выбранное окно с пересчитанными кривыми для графика наложения лет
  const activePattern = useMemo((): YearlyPattern | null => {
    if (manualActive) return manualPattern;
    const picked = patterns.find((p) => p.id === selectedPatternId) ?? patterns[0] ?? null;
    if (!picked) return null;
    return evaluateDateWindow(
      dailyBars,
      picked.startMonth,
      picked.startDay,
      picked.endMonth,
      picked.endDay,
      thresholdPct,
      picked.direction,
      true
    );
  }, [manualActive, manualPattern, patterns, selectedPatternId, dailyBars, thresholdPct]);

  const updateScan = <K extends keyof YearlyScanParams>(key: K, val: YearlyScanParams[K]) => {
    onScanParamsChange({ ...scanParams, [key]: val });
  };

  const handleHighlightAllYears = (pat: YearlyPattern, focusYear?: number) => {
    const ranges = pat.yearResults.map((yr) => ({
      startIndex: yr.entryIndex,
      endIndex: yr.exitIndex,
      color: yr.matchedThreshold
        ? pat.direction
        : ('vol' as const),
      label: `${yr.year}: ${formatPct(yr.returnPct)}`,
    }));
    const targetYr = focusYear
      ? pat.yearResults.find((y) => y.year === focusYear)
      : pat.yearResults[pat.yearResults.length - 1];
    onFocusOnChart({
      id: `${pat.id}-${focusYear ?? 'all'}`,
      label: `${pat.label} · ${pat.yearsMatched}/${pat.yearsTotal} лет (${pat.hitRatePct.toFixed(0)}%)`,
      ranges,
      zoomToRange: targetYr
        ? { startIndex: targetYr.entryIndex, endIndex: targetYr.exitIndex }
        : undefined,
    });
  };

  const startMaxDay = getMaxDayForMonth(scanParams.manualStartMonth);
  const endMaxDay = getMaxDayForMonth(scanParams.manualEndMonth);

  return (
    <div className="space-y-5">
      {/* Информация о склейке фьючерсов или короткой истории */}
      {stitchMeta && stitchMeta.contractsCount > 1 && (
        <div className="rounded-md border border-slate-800 bg-[#111827] px-4 py-2.5 text-xs text-slate-300 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-semibold text-amber-400">Склеена серия фьючерсов</span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span>Базовый актив: <strong className="font-mono text-slate-100">{stitchMeta.basicAsset}</strong></span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{stitchMeta.contractsCount} контрактов ({availableYears[0]}–{availableYears[availableYears.length - 1]})</span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="text-slate-400">Пропорциональная поправка цен (ratio-adjusted)</span>
        </div>
      )}

      {minYearsAutoAdjusted && (
        <div className="rounded-md border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          У <strong>{ticker}</strong> в базе есть история только с <strong>{firstDateLabel}</strong> ({availableYears.length} календарн. г.).
          Фильтр «Мин. лет» стоял на <strong>{scanParams.minYears} лет</strong>, поэтому поиск автоматически выполнен по доступным годам (от <strong>{effectiveMinYears} лет</strong>).
        </div>
      )}

      {!minYearsAutoAdjusted && availableYears.length < 3 && (
        <div className="rounded-md border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          В текущей выборке всего <strong>{availableYears.length}</strong> год(а) истории (с {firstDateLabel}). Чем меньше лет, тем выше риск случайного совпадения.
        </div>
      )}

      {/* Главная панель: автоматический поиск (без ручного ввода дат) */}
      <div className="rounded-lg border border-slate-800 bg-[#111827] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Автопоиск периодов, когда {ticker} стабильно рос или падал
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Указывать даты вручную не нужно — терминал сам перебирает весь календарный год и находит повторяющиеся отрезки.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1 rounded bg-slate-900 p-0.5">
            {DURATION_PRESETS.map((pr) => {
              const active = scanParams.minDurationDays === pr.min && scanParams.maxDurationDays === pr.max;
              return (
                <button
                  key={pr.label}
                  type="button"
                  onClick={() => {
                    setManualActive(false);
                    onScanParamsChange({
                      ...scanParams,
                      minDurationDays: pr.min,
                      maxDurationDays: pr.max,
                    });
                  }}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active ? 'bg-slate-800 text-amber-400' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {pr.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="space-y-1">
            <label className="block text-[11px] text-slate-400">Длина окна от (дней)</label>
            <input
              type="number"
              min={1}
              max={150}
              value={scanParams.minDurationDays}
              onChange={(e) => {
                const v = Math.max(1, Math.min(150, Number(e.target.value) || 1));
                setManualActive(false);
                updateScan('minDurationDays', v);
              }}
              className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 tabular-nums focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] text-slate-400">До (дней)</label>
            <input
              type="number"
              min={1}
              max={180}
              value={scanParams.maxDurationDays}
              onChange={(e) => {
                const v = Math.max(scanParams.minDurationDays, Math.min(180, Number(e.target.value) || 1));
                setManualActive(false);
                updateScan('maxDurationDays', v);
              }}
              className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 tabular-nums focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">Как часто срабатывало</span>
              <span className="font-mono text-amber-400 tabular-nums">≥ {scanParams.minHitRatePct}% лет</span>
            </div>
            <input
              type="range"
              min={50}
              max={100}
              step={5}
              value={scanParams.minHitRatePct}
              onChange={(e) => {
                setManualActive(false);
                updateScan('minHitRatePct', Number(e.target.value));
              }}
              className="w-full accent-amber-500 cursor-pointer mt-2"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] text-slate-400">
              Мин. лет (в базе {availableYears.length})
            </label>
            <select
              value={scanParams.minYears}
              onChange={(e) => {
                setManualActive(false);
                updateScan('minYears', Number(e.target.value));
              }}
              className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-amber-500 focus:outline-none cursor-pointer"
            >
              <option value={0}>Авто (от {resolveEffectiveMinYears(0, availableYears.length)} л.)</option>
              {[2, 3, 4, 5, 6, 7, 8, 10].map((y) => (
                <option key={y} value={y}>
                  {y} лет{y > availableYears.length ? ' (мало данных)' : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-3 text-xs text-slate-400">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={scanParams.deduplicate}
                onChange={(e) => updateScan('deduplicate', e.target.checked)}
                className="accent-amber-500 rounded cursor-pointer"
              />
              <span>Показывать только разные периоды (без похожих копий)</span>
            </label>

            <button
              type="button"
              onClick={() => setManualOpen((v) => !v)}
              className="inline-flex items-center gap-1 text-slate-400 hover:text-amber-400 transition-colors cursor-pointer"
            >
              <Calendar className="h-3.5 w-3.5" />
              <span>Проверить свои даты вручную</span>
              {manualOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>

          <span className="font-mono text-[11px] tabular-nums">
            Найдено: <strong className="text-slate-100">{patterns.length}</strong> · Цель: {direction === 'up' ? `▲ ≥+${thresholdPct.toFixed(1)}%` : direction === 'down' ? `▼ ≤−${thresholdPct.toFixed(1)}%` : `▲/▼ ≥${thresholdPct.toFixed(1)}%`}
          </span>
        </div>

        {/* Свёрнутая по умолчанию ручная проверка */}
        {manualOpen && (
          <div className="border-t border-slate-800 pt-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-300">
                Дополнительно: проверка выбранного вами отрезка дат
              </span>
              {direction === 'both' && (
                <div className="flex items-center gap-1 rounded bg-slate-900 p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setManualDir('up');
                      setManualActive(true);
                    }}
                    className={`rounded px-2 py-0.5 text-[11px] cursor-pointer ${
                      manualDir === 'up' ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400'
                    }`}
                  >
                    ▲ Рост
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManualDir('down');
                      setManualActive(true);
                    }}
                    className={`rounded px-2 py-0.5 text-[11px] cursor-pointer ${
                      manualDir === 'down' ? 'bg-rose-500/20 text-rose-300' : 'text-slate-400'
                    }`}
                  >
                    ▼ Падение
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <span className="block text-[11px] text-slate-400">Дата входа</span>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={startMaxDay}
                    value={scanParams.manualStartDay}
                    onChange={(e) => {
                      const v = Math.max(1, Math.min(startMaxDay, Number(e.target.value) || 1));
                      updateScan('manualStartDay', v);
                      setManualActive(true);
                    }}
                    className="w-14 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100 tabular-nums focus:border-amber-500 focus:outline-none"
                  />
                  <select
                    value={scanParams.manualStartMonth}
                    onChange={(e) => {
                      const m = Number(e.target.value);
                      const clampedD = Math.min(scanParams.manualStartDay, getMaxDayForMonth(m));
                      onScanParamsChange({ ...scanParams, manualStartMonth: m, manualStartDay: clampedD });
                      setManualActive(true);
                    }}
                    className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100 focus:border-amber-500 focus:outline-none cursor-pointer"
                  >
                    {MONTH_NAMES_RU.map((name, idx) => (
                      <option key={name} value={idx + 1}>{name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <span className="block text-[11px] text-slate-400">Дата выхода</span>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={endMaxDay}
                    value={scanParams.manualEndDay}
                    onChange={(e) => {
                      const v = Math.max(1, Math.min(endMaxDay, Number(e.target.value) || 1));
                      updateScan('manualEndDay', v);
                      setManualActive(true);
                    }}
                    className="w-14 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100 tabular-nums focus:border-amber-500 focus:outline-none"
                  />
                  <select
                    value={scanParams.manualEndMonth}
                    onChange={(e) => {
                      const m = Number(e.target.value);
                      const clampedD = Math.min(scanParams.manualEndDay, getMaxDayForMonth(m));
                      onScanParamsChange({ ...scanParams, manualEndMonth: m, manualEndDay: clampedD });
                      setManualActive(true);
                    }}
                    className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100 focus:border-amber-500 focus:outline-none cursor-pointer"
                  >
                    {MONTH_NAMES_RU.map((name, idx) => (
                      <option key={name} value={idx + 1}>{name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setManualActive(true);
                    detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className="w-full rounded bg-slate-800 px-3 py-1.5 text-xs font-medium text-amber-400 hover:bg-slate-700 transition-colors whitespace-nowrap cursor-pointer"
                >
                  Показать разбор{manualPattern ? ` (${manualPattern.durationDays} дн.)` : ''}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Детальный разбор выбранного периода */}
      {activePattern && (
        <div ref={detailRef} className="rounded-lg border border-slate-800 bg-[#111827] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h3 className="text-base font-semibold text-slate-50">
                  {activePattern.label}
                </h3>
                <span className="font-mono text-xs text-slate-400 tabular-nums">
                  {activePattern.durationDays} календарн. дн.
                </span>
                <span
                  className={`font-mono text-xs font-semibold tabular-nums ${
                    activePattern.direction === 'up' ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {activePattern.direction === 'up' ? '▲ Рост' : '▼ Падение'} ≥ {thresholdPct.toFixed(1)}% в {activePattern.yearsMatched} из {activePattern.yearsTotal} лет ({activePattern.hitRatePct.toFixed(0)}%)
                </span>
                {manualActive && (
                  <span className="text-[11px] text-amber-400">Ручная проверка</span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {(() => {
                const saved = isPatternSaved(activePattern);
                return (
                  <button
                    type="button"
                    onClick={() => onToggleSavePattern(activePattern)}
                    className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      saved
                        ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                        : 'border border-slate-700 bg-slate-800 text-slate-100 hover:border-amber-500/60 hover:text-amber-300'
                    }`}
                  >
                    {saved ? (
                      <>
                        <BookmarkCheck className="h-3.5 w-3.5" />
                        В плане
                      </>
                    ) : (
                      <>
                        <Bookmark className="h-3.5 w-3.5" />
                        В план
                      </>
                    )}
                  </button>
                );
              })()}
              <button
                type="button"
                onClick={() => {
                  exportYearOutcomesCsv(ticker, activePattern);
                  onToast('Разбивка по годам выгружена в CSV');
                }}
                className="inline-flex items-center gap-1.5 rounded bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                CSV по годам
              </button>
              <button
                type="button"
                onClick={() => handleHighlightAllYears(activePattern)}
                className="inline-flex items-center gap-1.5 rounded bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer whitespace-nowrap"
              >
                На свечной график
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Простое объяснение без сложных терминов */}
          <div className="border-b border-slate-800 bg-slate-950/40 px-4 py-2.5 text-xs leading-relaxed text-slate-200">
            {buildPlainSummary(ticker, activePattern, thresholdPct)}
          </div>

          {/* Метрики выбранного окна */}
          <div className="grid grid-cols-2 divide-y divide-slate-800 border-b border-slate-800 sm:grid-cols-3 lg:grid-cols-6 lg:divide-x lg:divide-y-0">
            <div className="px-4 py-2.5">
              <div className="text-[11px] text-slate-400">Совпало лет</div>
              <div className="mt-0.5 font-mono text-base font-semibold text-amber-400 tabular-nums">
                {activePattern.hitRatePct.toFixed(0)}%
              </div>
              <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                {activePattern.yearsMatched} из {activePattern.yearsTotal} · в плюс {activePattern.yearsPositiveDir}
              </div>
            </div>

            <div className="px-4 py-2.5">
              <div className="text-[11px] text-slate-400">Средний итог</div>
              <div className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${activePattern.avgReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {formatPct(activePattern.avgReturnPct)}
              </div>
              <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                обычно {formatPct(activePattern.medianReturnPct)}
              </div>
            </div>

            <div className="px-4 py-2.5">
              <div className="text-[11px] text-slate-400">Лучший / Худший</div>
              <div className="mt-0.5 font-mono text-xs font-semibold text-emerald-400 tabular-nums">
                {activePattern.maxReturnPct >= 0 ? formatPct(activePattern.maxReturnPct) : formatPct(activePattern.minReturnPct)}
              </div>
              <div className="text-[11px] font-mono text-rose-400 tabular-nums">
                {formatPct(activePattern.direction === 'up' ? activePattern.minReturnPct : activePattern.maxReturnPct)}
              </div>
            </div>

            <div className="px-4 py-2.5" title="Насколько сильно цена успевала уйти в нужную сторону внутри периода">
              <div className="text-[11px] text-slate-400">Лучший пик внутри</div>
              <div className="mt-0.5 font-mono text-base font-semibold text-emerald-400 tabular-nums">
                +{activePattern.avgMfePct.toFixed(2)}%
              </div>
              <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                макс. +{activePattern.maxMfePct.toFixed(2)}%
              </div>
            </div>

            <div className="px-4 py-2.5" title="Самое сильное временное движение против сделки внутри периода">
              <div className="text-[11px] text-slate-400">Просадка по пути</div>
              <div className="mt-0.5 font-mono text-base font-semibold text-rose-400 tabular-nums">
                {activePattern.avgMaePct.toFixed(2)}%
              </div>
              <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                худш. {activePattern.worstMaePct.toFixed(2)}%
              </div>
            </div>

            <div className="px-4 py-2.5" title="Во сколько раз средний итог больше средней просадки">
              <div className="text-[11px] text-slate-400">Прибыль / риск</div>
              <div className="mt-0.5 font-mono text-base font-semibold text-slate-100 tabular-nums">
                {activePattern.profitToMaeRatio.toFixed(2)}×
              </div>
              <div className="text-[11px] text-slate-500">
                по закрытию окна
              </div>
            </div>
          </div>

          {/* Рекомендуемые ориентиры Stop Loss и Take Profit */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 bg-[#0D1424] px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <div className="flex items-baseline gap-2" title={activePattern.direction === 'up' ? 'Выход из покупки, если цена пойдёт вниз против сделки' : 'Выход из шорта, если цена пойдёт вверх против сделки'}>
                <span className="text-slate-400">Рек. Stop Loss:</span>
                <span className="font-mono text-sm font-semibold text-rose-400 tabular-nums">
                  {activePattern.recommendedSlPct.toFixed(2)}%
                </span>
              </div>
              <div className="flex items-baseline gap-2" title="Реалистичная цель прибыли на основе прошлых лет">
                <span className="text-slate-400">Рек. Take Profit:</span>
                <span className="font-mono text-sm font-semibold text-emerald-400 tabular-nums">
                  +{activePattern.recommendedTpPct.toFixed(2)}%
                </span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-slate-400">Риск / Прибыль:</span>
                <span className="font-mono text-sm font-semibold text-amber-400 tabular-nums">
                  1 : {activePattern.riskRewardRatio.toFixed(2)}
                </span>
              </div>
            </div>
            <span className="text-[11px] text-slate-500">
              {activePattern.direction === 'up'
                ? 'Покупка: стоп ниже входа, тейк выше входа'
                : 'Шорт: стоп при росте цены, тейк при падении'}
            </span>
          </div>

          {/* Графики наложения лет и доходности по годам */}
          <div className="grid grid-cols-1 divide-y divide-slate-800 border-b border-slate-800 lg:grid-cols-2 lg:divide-x lg:divide-y-0">
            <div className="p-4">
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-200">Наложение кривых по годам (вход = 0%)</span>
                <span className="text-[11px] text-amber-400">― средняя траектория</span>
              </div>
              <YearlyOverlayChart pattern={activePattern} thresholdPct={thresholdPct} />
            </div>
            <div className="p-4">
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-200">Доходность по закрытию (Close → Close)</span>
                <span className="text-[11px] text-slate-500">порог {formatPct(activePattern.direction === 'up' ? thresholdPct : -thresholdPct)}</span>
              </div>
              <YearlyReturnBarsChart pattern={activePattern} thresholdPct={thresholdPct} />
            </div>
          </div>

          {/* Таблица исхода по каждому году */}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                  <th className="px-4 py-2">Год</th>
                  <th className="px-3 py-2">Вход (дата · цена)</th>
                  <th className="px-3 py-2">Выход (дата · цена)</th>
                  <th className="px-3 py-2 text-right">Итог %</th>
                  <th className="px-3 py-2 text-right">MFE %</th>
                  <th className="px-3 py-2 text-right">MAE %</th>
                  <th className="px-3 py-2">Результат</th>
                  <th className="px-4 py-2 text-right">График</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {[...activePattern.yearResults].reverse().map((yr) => (
                  <tr
                    key={yr.year}
                    onClick={() => handleHighlightAllYears(activePattern, yr.year)}
                    className="h-9 cursor-pointer transition-colors hover:bg-slate-800/50"
                  >
                    <td className="px-4 py-1.5 font-mono font-semibold text-slate-100 tabular-nums">
                      {yr.year}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-[11px] text-slate-300 tabular-nums whitespace-nowrap">
                      {yr.entryDateLabel} · <span className="text-slate-100">{formatPrice(yr.entryPrice)}</span>
                    </td>
                    <td className="px-3 py-1.5 font-mono text-[11px] text-slate-300 tabular-nums whitespace-nowrap">
                      {yr.exitDateLabel} · <span className="text-slate-100">{formatPrice(yr.exitPrice)}</span>
                    </td>
                    <td
                      className={`px-3 py-1.5 text-right font-mono font-semibold tabular-nums ${
                        yr.returnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {formatPct(yr.returnPct)}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono text-emerald-400 tabular-nums">
                      +{yr.mfePct.toFixed(2)}%
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono text-rose-400 tabular-nums">
                      {yr.maePct.toFixed(2)}%
                    </td>
                    <td className="px-3 py-1.5 text-[11px] whitespace-nowrap">
                      {yr.matchedThreshold ? (
                        <span className={activePattern.direction === 'up' ? 'text-emerald-400 font-medium' : 'text-rose-400 font-medium'}>
                          {activePattern.direction === 'up' ? '▲ Цель достигнута' : '▼ Цель достигнута'}
                        </span>
                      ) : yr.isDirectionPositive ? (
                        <span className="text-slate-400">В нужную сторону (&lt; {thresholdPct.toFixed(1)}%)</span>
                      ) : (
                        <span className="text-slate-500">Против ожидания</span>
                      )}
                    </td>
                    <td className="px-4 py-1.5 text-right">
                      <span className="inline-flex items-center gap-0.5 text-amber-400">
                        Открыть
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Таблица найденных повторяющихся периодов */}
      <div className="rounded-lg border border-slate-800 bg-[#111827] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h3 className="text-sm font-semibold text-slate-100">
              Найденные периоды с повторением из года в год
            </h3>
            <span className="text-xs text-slate-500">
              Отметьте нужные галочками и сохраните в «План» — клик по строке открывает график выше
            </span>
          </div>
          {patterns.length > 0 && (
            <div className="flex items-center gap-2 shrink-0">
              {checkedPatterns.length > 0 ? (
                <>
                  <button
                    type="button"
                    onClick={() => setCheckedIds(new Set())}
                    className="text-xs text-slate-400 hover:text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Снять выбор
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSaveAllPatterns(checkedPatterns);
                      setCheckedIds(new Set());
                    }}
                    className="inline-flex items-center gap-1.5 rounded bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400 cursor-pointer whitespace-nowrap"
                  >
                    <Bookmark className="h-3.5 w-3.5" />
                    В план выбранные ({checkedPatterns.length})
                  </button>
                </>
              ) : (
                <span className="text-[11px] text-slate-500 whitespace-nowrap">
                  Выберите периоды галочками слева
                </span>
              )}
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                <th className="w-10 px-3 py-2.5 text-center">
                  <input
                    type="checkbox"
                    checked={allChecked}
                    onChange={toggleCheckAll}
                    disabled={patterns.length === 0}
                    title="Выбрать все периоды в списке"
                    aria-label="Выбрать все периоды в списке"
                    className="accent-amber-500 rounded cursor-pointer disabled:opacity-30"
                  />
                </th>
                <th className="px-3 py-2.5">Период</th>
                <th className="px-3 py-2.5 text-right">Дней</th>
                <th className="px-3 py-2.5">Направление</th>
                <th className="px-3 py-2.5 text-right">Совпадение по годам</th>
                <th className="px-3 py-2.5 text-right">Сред. итог</th>
                <th className="px-3 py-2.5 text-right" title="Рекомендуемые Stop Loss и Take Profit по прошлым годам">SL / TP</th>
                <th className="px-3 py-2.5 text-right" title="Средний максимальный ход в нужную сторону внутри периода">Лучший пик</th>
                <th className="px-3 py-2.5 text-right" title="Самая сильная временная просадка против сделки внутри периода">Худш. просадка</th>
                <th className="px-4 py-2.5 text-right">Действия</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {patterns.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-10 text-center">
                    <p className="text-sm font-medium text-slate-200">
                      При текущих фильтрах (порог ≥ {thresholdPct.toFixed(1)}%, совпадение ≥ {scanParams.minHitRatePct}%, от {effectiveMinYears} лет) периоды не найдены
                    </p>
                    <p className="mt-1.5 text-xs text-slate-400">
                      Попробуйте расширить длину окна до 1–95 дней, включить режим «Авто» для лет или немного снизить процент совпадения.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setManualActive(false);
                        onScanParamsChange({
                          ...scanParams,
                          minDurationDays: 1,
                          maxDurationDays: 95,
                          minHitRatePct: 70,
                          minYears: 0,
                        });
                      }}
                      className="mt-4 inline-flex items-center rounded-md bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 transition-colors cursor-pointer"
                    >
                      Ослабить фильтры (Авто, 1–95 дн., ≥ 70%)
                    </button>
                  </td>
                </tr>
              ) : (
                patterns.map((p) => {
                  const isActive = !manualActive && (activePattern?.id === p.id);
                  const isChecked = checkedIds.has(p.id);
                  return (
                    <tr
                      key={p.id}
                      onClick={() => {
                        setManualActive(false);
                        setSelectedPatternId(p.id);
                        detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                      }}
                      className={`h-10 cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-amber-500/10'
                          : isChecked
                          ? 'bg-slate-800/40'
                          : 'hover:bg-slate-800/50'
                      }`}
                    >
                      <td
                        className="w-10 px-3 py-2 text-center"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleCheck(p.id)}
                          aria-label={`Выбрать период ${p.label}`}
                          className="accent-amber-500 rounded cursor-pointer"
                        />
                      </td>
                      <td className="px-3 py-2 font-medium text-slate-100 whitespace-nowrap">
                        {p.label}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-400 tabular-nums">
                        {p.durationDays}
                      </td>
                      <td
                        className={`px-3 py-2 font-medium whitespace-nowrap ${
                          p.direction === 'up' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {p.direction === 'up' ? '▲ Рост' : '▼ Падение'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-2">
                          <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-800">
                            <div
                              className={p.direction === 'up' ? 'h-full bg-emerald-500' : 'h-full bg-rose-500'}
                              style={{ width: `${Math.min(100, p.hitRatePct)}%` }}
                            />
                          </div>
                          <span className="text-slate-100 font-semibold w-10 text-right">
                            {p.hitRatePct.toFixed(0)}%
                          </span>
                          <span className="text-slate-500">
                            ({p.yearsMatched}/{p.yearsTotal})
                          </span>
                        </div>
                      </td>
                      <td
                        className={`px-3 py-2 text-right font-mono font-semibold tabular-nums ${
                          p.avgReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {formatPct(p.avgReturnPct)}
                      </td>
                      <td
                        className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap"
                        title={`Stop Loss ${p.recommendedSlPct.toFixed(2)}% / Take Profit +${p.recommendedTpPct.toFixed(2)}% (R/R 1:${p.riskRewardRatio.toFixed(2)})`}
                      >
                        <span className="text-rose-400">{p.recommendedSlPct.toFixed(1)}%</span>
                        <span className="mx-1 text-slate-600">/</span>
                        <span className="text-emerald-400">+{p.recommendedTpPct.toFixed(1)}%</span>
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-emerald-400 tabular-nums">
                        +{p.avgMfePct.toFixed(2)}%
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-rose-400 tabular-nums">
                        {p.worstMaePct.toFixed(2)}%
                      </td>
                      <td className="px-4 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-2.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleSavePattern(p);
                            }}
                            title={isPatternSaved(p) ? 'Убрать из плана' : 'Добавить в план'}
                            aria-label={isPatternSaved(p) ? 'Убрать из плана' : 'Добавить в план'}
                            className={`inline-flex items-center justify-center rounded p-1 transition-colors cursor-pointer ${
                              isPatternSaved(p)
                                ? 'text-emerald-400 hover:bg-emerald-500/15'
                                : 'text-slate-400 hover:bg-slate-800 hover:text-amber-300'
                            }`}
                          >
                            {isPatternSaved(p) ? (
                              <BookmarkCheck className="h-3.5 w-3.5" />
                            ) : (
                              <Bookmark className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleHighlightAllYears(p);
                            }}
                            className="inline-flex items-center gap-0.5 text-amber-400 hover:text-amber-300 cursor-pointer"
                          >
                            Зоны
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
