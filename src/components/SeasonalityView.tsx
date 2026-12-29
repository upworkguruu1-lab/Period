import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts';
import { ArrowUpRight } from 'lucide-react';
import { formatPct } from '../lib/analytics';
import type { AnalysisResult, HeatmapMatrix, HighlightFocus, SeasonalWindow } from '../types/market';

interface SeasonalityViewProps {
  analysis: AnalysisResult;
  thresholdPct: number;
  onFocusOnChart: (focus: HighlightFocus) => void;
}

type SeasonTab = 'top' | 'month' | 'halfDecade' | 'weekday' | 'dayOfMonth' | 'hour';

const HeatmapChart: React.FC<{
  matrix: HeatmapMatrix;
  onCellClick: (cell: HeatmapMatrix['cells'][number]) => void;
  height?: number;
}> = ({ matrix, onCellClick, height = 280 }) => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current);
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(ref.current);

    const maxRate = Math.max(10, ...matrix.cells.map((c) => c.hitRatePct));
    const data = matrix.cells.map((c) => [c.x, c.y, Number(c.hitRatePct.toFixed(1))]);

    chart.setOption({
      animation: false,
      backgroundColor: 'transparent',
      tooltip: {
        position: 'top',
        backgroundColor: 'rgba(15, 23, 42, 0.96)',
        borderColor: '#334155',
        borderWidth: 1,
        textStyle: { color: '#E2E8F0', fontSize: 12, fontFamily: 'Manrope, sans-serif' },
        formatter: (param: unknown) => {
          const p = param as { data?: [number, number, number] };
          const [x, y] = p.data ?? [0, 0, 0];
          const cell = matrix.cells.find((c) => c.x === x && c.y === y);
          if (!cell) return '';
          return [
            `<div style="font-weight:600;margin-bottom:4px">${cell.label}</div>`,
            `<div style="font-family:'JetBrains Mono',monospace;font-size:11px;display:grid;grid-template-columns:auto auto;gap:2px 14px">`,
            `<span style="color:#94A3B8">Вероятность</span><span style="text-align:right;color:#F59E0B">${cell.hitRatePct.toFixed(1)}%</span>`,
            `<span style="color:#94A3B8">Импульсов</span><span style="text-align:right">${cell.hitCount} из ${cell.totalSamples}</span>`,
            `<span style="color:#94A3B8">Рост / Падение</span><span style="text-align:right"><span style="color:#10B981">${cell.upCount}</span> / <span style="color:#EF4444">${cell.downCount}</span></span>`,
            `<span style="color:#94A3B8">Средний |ход|</span><span style="text-align:right">${cell.avgAbsPct.toFixed(2)}%</span>`,
            `</div>`,
            cell.hitCount > 0
              ? `<div style="margin-top:5px;font-size:10px;color:#94A3B8">Нажмите, чтобы подсветить на графике</div>`
              : '',
          ].join('');
        },
      },
      grid: { left: 48, right: 16, top: 12, bottom: 32 },
      xAxis: {
        type: 'category',
        data: matrix.xLabels,
        splitArea: { show: false },
        axisLine: { lineStyle: { color: '#1F2937' } },
        axisLabel: { color: '#94A3B8', fontFamily: 'JetBrains Mono, monospace', fontSize: 10 },
      },
      yAxis: {
        type: 'category',
        data: matrix.yLabels,
        splitArea: { show: false },
        axisLine: { lineStyle: { color: '#1F2937' } },
        axisLabel: { color: '#94A3B8', fontFamily: 'JetBrains Mono, monospace', fontSize: 10 },
      },
      visualMap: {
        show: false,
        min: 0,
        max: maxRate,
        inRange: {
          color: ['#0F172A', '#1E293B', '#78350F', '#D97706', '#F59E0B'],
        },
      },
      series: [
        {
          type: 'heatmap',
          data,
          itemStyle: {
            borderColor: '#0B1120',
            borderWidth: 1,
          },
          emphasis: {
            itemStyle: {
              borderColor: '#F8FAFC',
              borderWidth: 1.5,
            },
          },
        },
      ],
    });

    chart.on('click', (params: unknown) => {
      const p = params as { data?: [number, number, number] };
      if (!p.data) return;
      const [x, y] = p.data;
      const cell = matrix.cells.find((c) => c.x === x && c.y === y);
      if (cell && cell.hitCount > 0) {
        onCellClick(cell);
      }
    });

    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [matrix, onCellClick]);

  return (
    <div className="rounded-lg border border-slate-800 bg-[#111827] p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-100">{matrix.title}</h3>
        <span className="text-[11px] text-slate-500">Клик по ячейке → подсветка на графике</span>
      </div>
      <div ref={ref} style={{ height }} className="w-full" />
    </div>
  );
};

const WindowBarChart: React.FC<{ windows: SeasonalWindow[] }> = ({ windows }) => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ref.current || windows.length === 0) return;
    const chart = echarts.init(ref.current);
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(ref.current);

    chart.setOption({
      animation: false,
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: 'rgba(15, 23, 42, 0.96)',
        borderColor: '#334155',
        borderWidth: 1,
        textStyle: { color: '#E2E8F0', fontSize: 12 },
        formatter: (raw: unknown) => {
          const arr = Array.isArray(raw) ? raw : [];
          const first = arr[0] as { dataIndex?: number };
          const w = windows[first?.dataIndex ?? 0];
          if (!w) return '';
          return `<div><strong>${w.label}</strong></div><div style="font-family:'JetBrains Mono',monospace;font-size:11px;margin-top:4px">Вероятность: ${w.hitRatePct.toFixed(1)}%<br/>Импульсов: ${w.hitCount} / ${w.totalSamples}<br/>Рост: ${w.upCount} · Падение: ${w.downCount}</div>`;
        },
      },
      grid: { left: 42, right: 16, top: 16, bottom: 38 },
      xAxis: {
        type: 'category',
        data: windows.map((w) => w.label.replace(' число', '').replace(' МСК', '').replace('Понедельник', 'Пн').replace('Вторник', 'Вт').replace('Среда', 'Ср').replace('Четверг', 'Чт').replace('Пятница', 'Пт').replace('Суббота', 'Сб').replace('Воскресенье', 'Вс')),
        axisLine: { lineStyle: { color: '#1F2937' } },
        axisLabel: { color: '#94A3B8', fontFamily: 'JetBrains Mono, monospace', fontSize: 10, rotate: windows.length > 14 ? 45 : 0 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: 'rgba(31, 41, 55, 0.65)' } },
        axisLabel: { color: '#64748B', fontFamily: 'JetBrains Mono, monospace', fontSize: 10, formatter: '{value}%' },
      },
      series: [
        {
          type: 'bar',
          data: windows.map((w) => ({
            value: Number(w.hitRatePct.toFixed(1)),
            itemStyle: {
              color:
                w.dominantDirection === 'up'
                  ? '#10B981'
                  : w.dominantDirection === 'down'
                    ? '#EF4444'
                    : '#F59E0B',
              borderRadius: [2, 2, 0, 0],
            },
          })),
          barMaxWidth: 28,
        },
      ],
    });

    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [windows]);

  return <div ref={ref} className="h-[220px] w-full" />;
};

export const SeasonalityView: React.FC<SeasonalityViewProps> = ({
  analysis,
  thresholdPct,
  onFocusOnChart,
}) => {
  const [subTab, setSubTab] = useState<SeasonTab>('top');

  const eventsById = useMemo(() => {
    const map = new Map<string, typeof analysis.events[number]>();
    for (const ev of analysis.events) map.set(ev.id, ev);
    return map;
  }, [analysis.events]);

  const activeRows = useMemo((): SeasonalWindow[] => {
    switch (subTab) {
      case 'month':
        return analysis.byMonth;
      case 'halfDecade':
        return analysis.byDayRange;
      case 'weekday':
        return analysis.byWeekday;
      case 'dayOfMonth':
        return analysis.byDayOfMonth;
      case 'hour':
        return analysis.byHour;
      default:
        return analysis.topWindows;
    }
  }, [subTab, analysis]);

  const handleWindowClick = (w: SeasonalWindow) => {
    if (w.highlightRanges.length === 0) return;
    const latest = w.highlightRanges[w.highlightRanges.length - 1];
    onFocusOnChart({
      id: w.id,
      label: `${w.label} (${w.hitCount} импульсов)`,
      ranges: w.highlightRanges.map((r) => ({
        startIndex: r.startIndex,
        endIndex: r.endIndex,
        color: r.direction,
      })),
      zoomToRange: latest ? { startIndex: latest.startIndex, endIndex: latest.endIndex } : undefined,
    });
  };

  const handleCellClick = (cell: HeatmapMatrix['cells'][number]) => {
    const ranges = cell.eventIds
      .map((id) => eventsById.get(id))
      .filter((e): e is NonNullable<typeof e> => Boolean(e))
      .map((ev) => ({
        startIndex: ev.startIndex,
        endIndex: ev.endIndex,
        color: ev.direction,
      }));
    if (!ranges.length) return;
    const latest = ranges[ranges.length - 1];
    onFocusOnChart({
      id: `hm-${cell.x}-${cell.y}`,
      label: `${cell.label} (${cell.hitCount} импульсов)`,
      ranges,
      zoomToRange: { startIndex: latest.startIndex, endIndex: latest.endIndex },
    });
  };

  const tabs: Array<{ id: SeasonTab; label: string }> = [
    { id: 'top', label: 'Топ окон' },
    { id: 'month', label: 'По месяцам' },
    { id: 'halfDecade', label: 'Диапазоны дат' },
    { id: 'weekday', label: 'Дни недели' },
    { id: 'dayOfMonth', label: 'Числа месяца' },
    ...(analysis.isIntraday ? [{ id: 'hour' as SeasonTab, label: 'Часы МСК' }] : []),
  ];

  const groupLabel = (g: SeasonalWindow['group']) => {
    switch (g) {
      case 'month':
        return 'Месяц';
      case 'weekday':
        return 'День недели';
      case 'dayOfMonth':
        return 'Число месяца';
      case 'halfDecade':
        return 'Диапазон дат';
      case 'hour':
        return 'Час МСК';
    }
  };

  return (
    <div className="space-y-5">
      {/* Тепловые карты */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <HeatmapChart matrix={analysis.primaryHeatmap} onCellClick={handleCellClick} />
        <HeatmapChart matrix={analysis.secondaryHeatmap} onCellClick={handleCellClick} />
      </div>

      {/* Секция таблиц и распределения */}
      <div className="rounded-lg border border-slate-800 bg-[#111827] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
          <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-900 p-0.5">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  subTab === t.id
                    ? 'bg-slate-800 text-amber-400'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            Порог ≥ {thresholdPct.toFixed(1)}% · Время МСК
          </span>
        </div>

        {activeRows.length > 0 && subTab !== 'top' && (
          <div className="border-b border-slate-800/80 px-4 pt-3">
            <WindowBarChart windows={activeRows} />
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                <th className="px-4 py-2.5">Период</th>
                <th className="px-3 py-2.5">Тип</th>
                <th className="px-3 py-2.5 text-right">Вероятность</th>
                <th className="px-3 py-2.5 text-right">Сработало / Всего</th>
                <th className="px-3 py-2.5 text-right">▲ Рост / ▼ Паден.</th>
                <th className="px-3 py-2.5 text-right">Сред |ход|</th>
                <th className="px-3 py-2.5 text-right">Медиана</th>
                <th className="px-3 py-2.5 text-right">Макс ▲ / ▼</th>
                <th className="px-3 py-2.5 text-right">Лет</th>
                <th className="px-4 py-2.5 text-right">График</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {activeRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                    Недостаточно повторяющихся импульсов при текущем пороге. Попробуйте снизить порог ниже {thresholdPct.toFixed(1)}%.
                  </td>
                </tr>
              ) : (
                activeRows.map((w) => (
                  <tr
                    key={w.id}
                    onClick={() => handleWindowClick(w)}
                    className={`h-10 transition-colors ${
                      w.hitCount > 0 ? 'cursor-pointer hover:bg-slate-800/50' : 'opacity-60'
                    }`}
                  >
                    <td className="px-4 py-2 font-medium text-slate-100 whitespace-nowrap">{w.label}</td>
                    <td className="px-3 py-2 text-slate-500 whitespace-nowrap">{groupLabel(w.group)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      <div className="inline-flex items-center justify-end gap-2">
                        <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-800">
                          <div
                            className={`h-full ${
                              w.dominantDirection === 'up'
                                ? 'bg-emerald-500'
                                : w.dominantDirection === 'down'
                                  ? 'bg-rose-500'
                                  : 'bg-amber-500'
                            }`}
                            style={{ width: `${Math.min(100, w.hitRatePct)}%` }}
                          />
                        </div>
                        <span className="w-11 text-right text-slate-100 font-medium">
                          {w.hitRatePct.toFixed(1)}%
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-300 tabular-nums whitespace-nowrap">
                      {w.hitCount} / {w.totalSamples}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className="text-emerald-400">{w.upCount}</span>
                      <span className="text-slate-600 mx-1">/</span>
                      <span className="text-rose-400">{w.downCount}</span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-200 tabular-nums">
                      {w.hitCount ? `${w.avgAbsMovePct.toFixed(2)}%` : '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-300 tabular-nums">
                      {w.hitCount ? `${w.medianAbsMovePct.toFixed(2)}%` : '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                      {w.maxUpPct > 0 ? (
                        <span className="text-emerald-400">{formatPct(w.maxUpPct)}</span>
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                      <span className="text-slate-700 mx-1">·</span>
                      {w.maxDownPct < 0 ? (
                        <span className="text-rose-400">{formatPct(w.maxDownPct)}</span>
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-400 tabular-nums">
                      {w.yearsObserved}
                    </td>
                    <td className="px-4 py-2 text-right">
                      {w.hitCount > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-amber-400 hover:text-amber-300">
                          Показать
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
