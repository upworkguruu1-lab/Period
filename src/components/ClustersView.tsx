import React, { useEffect, useRef, useState } from 'react';
import * as echarts from 'echarts';
import { ArrowUpRight } from 'lucide-react';
import { extractMskParts, formatPct } from '../lib/analytics';
import type { AnalysisResult, Candle, HighlightFocus, VolatilityCluster } from '../types/market';

interface ClustersViewProps {
  candles: Candle[];
  analysis: AnalysisResult;
  volPercentile: number;
  onFocusOnChart: (focus: HighlightFocus) => void;
}

export const ClustersView: React.FC<ClustersViewProps> = ({
  candles,
  analysis,
  volPercentile,
  onFocusOnChart,
}) => {
  const [mode, setMode] = useState<'event_cluster' | 'volatility_regime'>('event_cluster');
  const chartRef = useRef<HTMLDivElement>(null);

  const items = mode === 'event_cluster' ? analysis.eventClusters : analysis.volRegimes;

  useEffect(() => {
    if (!chartRef.current || candles.length === 0) return;
    const chart = echarts.init(chartRef.current);
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(chartRef.current);

    const labels = candles.map((c) => extractMskParts(c.time, analysis.isIntraday).label);
    const atrData = analysis.atrPctSeries.map((v) => Number(v.toFixed(3)));

    const markAreaData = items.slice(0, 60).map((cl) => [
      {
        xAxis: cl.startIndex,
        itemStyle: {
          color:
            mode === 'event_cluster'
              ? 'rgba(245, 158, 11, 0.2)'
              : 'rgba(56, 189, 248, 0.18)',
        },
      },
      { xAxis: cl.endIndex },
    ]);

    chart.setOption({
      animation: false,
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(15, 23, 42, 0.96)',
        borderColor: '#334155',
        borderWidth: 1,
        textStyle: { color: '#E2E8F0', fontSize: 12, fontFamily: 'Manrope, sans-serif' },
        formatter: (raw: unknown) => {
          const list = Array.isArray(raw) ? raw : [];
          const p = list[0] as { dataIndex?: number };
          const idx = p?.dataIndex ?? 0;
          const v = analysis.atrPctSeries[idx] ?? 0;
          return `<div style="font-family:'JetBrains Mono',monospace;font-size:11px"><div style="color:#94A3B8;margin-bottom:4px">${labels[idx]} МСК</div><div>ATR%: <strong style="color:#38BDF8">${v.toFixed(2)}%</strong></div><div style="color:#64748B">Порог режима: ${analysis.atrThresholdPct.toFixed(2)}%</div></div>`;
        },
      },
      grid: { left: 48, right: 20, top: 20, bottom: 28 },
      xAxis: {
        type: 'category',
        data: labels,
        axisLine: { lineStyle: { color: '#1F2937' } },
        axisLabel: {
          color: '#64748B',
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 10,
          hideOverlap: true,
        },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: 'rgba(31, 41, 55, 0.65)' } },
        axisLabel: {
          color: '#94A3B8',
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 10,
          formatter: '{value}%',
        },
      },
      series: [
        {
          name: 'ATR %',
          type: 'line',
          data: atrData,
          showSymbol: false,
          lineStyle: { color: '#38BDF8', width: 1.5 },
          areaStyle: { color: 'rgba(56, 189, 248, 0.06)' },
          markArea: {
            silent: true,
            data: markAreaData as never,
          },
          markLine: analysis.atrThresholdPct > 0
            ? {
                silent: true,
                symbol: 'none',
                lineStyle: { color: '#F59E0B', type: 'dashed', width: 1 },
                label: {
                  show: true,
                  position: 'insideEndTop',
                  color: '#F59E0B',
                  fontFamily: 'JetBrains Mono, monospace',
                  fontSize: 10,
                  formatter: `P${volPercentile}: ${analysis.atrThresholdPct.toFixed(2)}%`,
                },
                data: [{ yAxis: Number(analysis.atrThresholdPct.toFixed(3)) }],
              }
            : undefined,
        },
      ],
    });

    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, [candles, analysis, items, mode, volPercentile]);

  const handleRowClick = (cl: VolatilityCluster) => {
    const color =
      cl.kind === 'volatility_regime'
        ? 'vol'
        : cl.dominantDirection === 'up'
          ? 'up'
          : cl.dominantDirection === 'down'
            ? 'down'
            : 'vol';
    onFocusOnChart({
      id: cl.id,
      label: `${cl.label} (${cl.eventCount} импульсов)`,
      ranges: [
        {
          startIndex: cl.startIndex,
          endIndex: cl.endIndex,
          color,
          label: cl.kind === 'event_cluster' ? `${cl.eventCount} имп.` : `ATR x${cl.atrMultiplier.toFixed(1)}`,
        },
      ],
      zoomToRange: { startIndex: cl.startIndex, endIndex: cl.endIndex },
    });
  };

  return (
    <div className="space-y-5">
      {/* График режимов волатильности */}
      <div className="rounded-lg border border-slate-800 bg-[#111827] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Профиль волатильности (ATR%) и выделенные периоды
            </h3>
            <p className="text-xs text-slate-400">
              Базовый медианный ATR%: <span className="font-mono text-slate-200 tabular-nums">{analysis.baselineAtrPct.toFixed(2)}%</span>
              <span className="mx-2 text-slate-700" aria-hidden="true">·</span>
              Порог всплеска (P{volPercentile}): <span className="font-mono text-amber-400 tabular-nums">{analysis.atrThresholdPct.toFixed(2)}%</span>
            </p>
          </div>

          <div className="flex items-center gap-1 rounded-md bg-slate-900 p-0.5">
            <button
              type="button"
              onClick={() => setMode('event_cluster')}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'event_cluster'
                  ? 'bg-slate-800 text-amber-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Кластеры импульсов ({analysis.eventClusters.length})
            </button>
            <button
              type="button"
              onClick={() => setMode('volatility_regime')}
              className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'volatility_regime'
                  ? 'bg-slate-800 text-sky-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Режимы ATR ({analysis.volRegimes.length})
            </button>
          </div>
        </div>
        <div ref={chartRef} className="h-[220px] w-full" />
      </div>

      {/* Таблица кластеров */}
      <div className="rounded-lg border border-slate-800 bg-[#111827] overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <h3 className="text-sm font-semibold text-slate-100">
            {mode === 'event_cluster'
              ? 'Периоды серийных движений от порога'
              : 'Периоды повышенной волатильности (выше порога ATR)'}
          </h3>
          <span className="text-xs text-slate-500">
            Нажмите на строку для фокуса на графике
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                <th className="px-4 py-2.5">Период (МСК)</th>
                <th className="px-3 py-2.5 text-right">Свечей</th>
                <th className="px-3 py-2.5 text-right">Импульсов</th>
                <th className="px-3 py-2.5 text-right">▲ / ▼</th>
                <th className="px-3 py-2.5 text-right">Итог %</th>
                <th className="px-3 py-2.5 text-right">Макс. ход</th>
                <th className="px-3 py-2.5 text-right">Сумма |%|</th>
                <th className="px-3 py-2.5 text-right">Сред / Пик ATR</th>
                <th className="px-3 py-2.5 text-right">К базе</th>
                <th className="px-4 py-2.5 text-right">График</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                    При текущих параметрах кластеры не обнаружены. Уменьшите порог движения или увеличьте макс. разрыв в левой панели.
                  </td>
                </tr>
              ) : (
                items.map((cl) => (
                  <tr
                    key={cl.id}
                    onClick={() => handleRowClick(cl)}
                    className="h-10 cursor-pointer transition-colors hover:bg-slate-800/50"
                  >
                    <td className="px-4 py-2 font-mono text-[11px] text-slate-100 whitespace-nowrap tabular-nums">
                      {cl.label}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-300 tabular-nums">
                      {cl.barsCount}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-100 font-medium tabular-nums">
                      {cl.eventCount}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className="text-emerald-400">{cl.upCount}</span>
                      <span className="text-slate-600 mx-1">/</span>
                      <span className="text-rose-400">{cl.downCount}</span>
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-mono font-medium tabular-nums ${
                        cl.netChangePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {formatPct(cl.netChangePct)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-200 tabular-nums">
                      {cl.maxMovePct > 0 ? `${cl.maxMovePct.toFixed(2)}%` : '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-300 tabular-nums">
                      {cl.cumulativeAbsMovePct > 0 ? `${cl.cumulativeAbsMovePct.toFixed(2)}%` : '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-300 tabular-nums whitespace-nowrap">
                      {cl.avgAtrPct.toFixed(2)}% / <span className="text-sky-300">{cl.peakAtrPct.toFixed(2)}%</span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-amber-400 tabular-nums">
                      ×{cl.atrMultiplier.toFixed(2)}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <span className="inline-flex items-center gap-0.5 text-amber-400">
                        Открыть
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </span>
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
