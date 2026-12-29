import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts';
import { X } from 'lucide-react';
import { extractMskParts, formatPct, formatPrice, formatVolume } from '../lib/analytics';
import type { AnalysisResult, Candle, HighlightFocus } from '../types/market';

interface CandlestickChartProps {
  candles: Candle[];
  analysis: AnalysisResult;
  ticker: string;
  currency?: string;
  focus: HighlightFocus | null;
  onClearFocus: () => void;
}

export const CandlestickChart: React.FC<CandlestickChartProps> = ({
  candles,
  analysis,
  ticker,
  currency,
  focus,
  onClearFocus,
}) => {
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  const [showMoves, setShowMoves] = useState(true);
  const [showClusters, setShowClusters] = useState(true);
  const [showVolRegimes, setShowVolRegimes] = useState(false);

  const labels = useMemo(() => {
    return candles.map((c) => extractMskParts(c.time, analysis.isIntraday).label);
  }, [candles, analysis.isIntraday]);

  const eventByEndIdx = useMemo(() => {
    const map = new Map<number, typeof analysis.events[number]>();
    for (const ev of analysis.events) {
      map.set(ev.endIndex, ev);
    }
    return map;
  }, [analysis.events]);

  useEffect(() => {
    if (!chartContainerRef.current) return;
    const instance = echarts.init(chartContainerRef.current, undefined, { renderer: 'canvas' });
    chartRef.current = instance;

    const ro = new ResizeObserver(() => {
      instance.resize();
    });
    ro.observe(chartContainerRef.current);

    return () => {
      ro.disconnect();
      instance.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || candles.length === 0) return;

    const ohlc = candles.map((c) => [c.open, c.close, c.low, c.high]);
    const volumes = candles.map((c) => ({
      value: c.volume,
      itemStyle: {
        color: c.close >= c.open ? 'rgba(16, 185, 129, 0.35)' : 'rgba(239, 68, 68, 0.35)',
      },
    }));
    const atrData = analysis.atrPctSeries.map((v) => Number(v.toFixed(3)));

    // Подготовка зон подсветки (markArea)
    const markAreaData: Array<Array<Record<string, unknown>>> = [];

    if (focus) {
      for (const r of focus.ranges.slice(0, 120)) {
        const sIdx = Math.max(0, Math.min(candles.length - 1, r.startIndex));
        const eIdx = Math.max(sIdx, Math.min(candles.length - 1, r.endIndex));
        const bg =
          r.color === 'up'
            ? 'rgba(16, 185, 129, 0.24)'
            : r.color === 'down'
              ? 'rgba(239, 68, 68, 0.24)'
              : 'rgba(245, 158, 11, 0.22)';
        const border =
          r.color === 'up'
            ? 'rgba(16, 185, 129, 0.7)'
            : r.color === 'down'
              ? 'rgba(239, 68, 68, 0.7)'
              : 'rgba(245, 158, 11, 0.75)';
        markAreaData.push([
          {
            name: r.label ?? '',
            xAxis: sIdx,
            itemStyle: {
              color: bg,
              borderColor: border,
              borderWidth: 1,
            },
          },
          { xAxis: eIdx },
        ]);
      }
    } else {
      if (showClusters) {
        for (const cl of analysis.eventClusters.slice(0, 80)) {
          markAreaData.push([
            {
              xAxis: cl.startIndex,
              itemStyle: {
                color: 'rgba(245, 158, 11, 0.08)',
                borderColor: 'rgba(245, 158, 11, 0.28)',
                borderWidth: 1,
                borderType: 'dashed',
              },
            },
            { xAxis: cl.endIndex },
          ]);
        }
      }

      if (showVolRegimes) {
        for (const vr of analysis.volRegimes.slice(0, 80)) {
          markAreaData.push([
            {
              xAxis: vr.startIndex,
              itemStyle: {
                color: 'rgba(56, 189, 248, 0.09)',
              },
            },
            { xAxis: vr.endIndex },
          ]);
        }
      }

      if (showMoves) {
        // Ограничиваем число полупрозрачных прямоугольников для плавности отрисовки
        const movesToDraw =
          analysis.events.length > 180
            ? [...analysis.events].sort((a, b) => b.absChangePct - a.absChangePct).slice(0, 180)
            : analysis.events;

        for (const ev of movesToDraw) {
          markAreaData.push([
            {
              xAxis: ev.startIndex,
              itemStyle: {
                color:
                  ev.direction === 'up'
                    ? 'rgba(16, 185, 129, 0.14)'
                    : 'rgba(239, 68, 68, 0.14)',
              },
            },
            { xAxis: ev.endIndex },
          ]);
        }
      }
    }

    // Маркеры треугольников на самых значимых импульсах
    const markerEvents = focus
      ? []
      : analysis.events.length > 120
        ? [...analysis.events].sort((a, b) => b.absChangePct - a.absChangePct).slice(0, 120)
        : analysis.events;

    const markPointData = markerEvents.map((ev) => ({
      coord: [ev.endIndex, ev.direction === 'up' ? candles[ev.endIndex].low : candles[ev.endIndex].high],
      value: formatPct(ev.changePct),
      symbol: 'triangle',
      symbolSize: 7,
      symbolRotate: ev.direction === 'up' ? 0 : 180,
      symbolOffset: [0, ev.direction === 'up' ? 10 : -10],
      itemStyle: {
        color: ev.direction === 'up' ? '#10B981' : '#EF4444',
      },
      label: { show: false },
    }));

    // Вычисляем стартовый диапазон масштабирования
    let startPct = candles.length > 260 ? Math.max(0, 100 - (240 / candles.length) * 100) : 0;
    let endPct = 100;

    if (focus?.zoomToRange) {
      const len = candles.length;
      const span = Math.max(8, focus.zoomToRange.endIndex - focus.zoomToRange.startIndex + 1);
      const pad = Math.max(12, Math.round(span * 1.4));
      const zStart = Math.max(0, focus.zoomToRange.startIndex - pad);
      const zEnd = Math.min(len - 1, focus.zoomToRange.endIndex + pad);
      startPct = (zStart / Math.max(1, len - 1)) * 100;
      endPct = (zEnd / Math.max(1, len - 1)) * 100;
    }

    const option: echarts.EChartsOption = {
      animation: false,
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: {
          type: 'cross',
          lineStyle: { color: '#475569', width: 1, type: 'dashed' },
          crossStyle: { color: '#475569' },
          label: {
            backgroundColor: '#1E293B',
            color: '#E2E8F0',
            fontFamily: 'JetBrains Mono, monospace',
            fontSize: 11,
          },
        },
        backgroundColor: 'rgba(15, 23, 42, 0.96)',
        borderColor: '#334155',
        borderWidth: 1,
        textStyle: {
          color: '#E2E8F0',
          fontFamily: 'Manrope, sans-serif',
          fontSize: 12,
        },
        formatter: (rawParams: unknown) => {
          const list = Array.isArray(rawParams) ? rawParams : [];
          if (!list.length) return '';
          const first = list[0] as { dataIndex?: number };
          const idx = first.dataIndex ?? 0;
          const c = candles[idx];
          if (!c) return '';
          const prevClose = idx > 0 ? candles[idx - 1].close : c.open;
          const chg = prevClose > 0 ? ((c.close - prevClose) / prevClose) * 100 : 0;
          const ev = eventByEndIdx.get(idx);
          const atr = analysis.atrPctSeries[idx] ?? 0;
          const chgColor = chg >= 0 ? '#10B981' : '#EF4444';
          const rangePct = c.open > 0 ? ((c.high - c.low) / c.open) * 100 : 0;

          const lines = [
            `<div style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#94A3B8;margin-bottom:6px">${labels[idx]} МСК</div>`,
            `<div style="display:grid;grid-template-columns:auto auto;gap:2px 16px;font-family:'JetBrains Mono',monospace;font-size:11px;font-variant-numeric:tabular-nums">`,
            `<span style="color:#64748B">Откр.</span><span style="text-align:right">${formatPrice(c.open)}</span>`,
            `<span style="color:#64748B">Макс.</span><span style="text-align:right">${formatPrice(c.high)}</span>`,
            `<span style="color:#64748B">Мин.</span><span style="text-align:right">${formatPrice(c.low)}</span>`,
            `<span style="color:#64748B">Закр.</span><span style="text-align:right;font-weight:600">${formatPrice(c.close)}</span>`,
            `<span style="color:#64748B">Изм.</span><span style="text-align:right;color:${chgColor};font-weight:600">${formatPct(chg)}</span>`,
            `<span style="color:#64748B">Размах</span><span style="text-align:right">${rangePct.toFixed(2)}%</span>`,
            `<span style="color:#64748B">Объём</span><span style="text-align:right">${formatVolume(c.volume)}</span>`,
            `<span style="color:#64748B">ATR%</span><span style="text-align:right;color:#38BDF8">${atr.toFixed(2)}%</span>`,
            `</div>`,
          ];

          if (ev) {
            const evCol = ev.direction === 'up' ? '#10B981' : '#EF4444';
            const arrow = ev.direction === 'up' ? '▲ Импульс роста' : '▼ Импульс падения';
            lines.push(
              `<div style="margin-top:6px;padding-top:6px;border-top:1px solid #1E293B;font-family:'JetBrains Mono',monospace;font-size:11px;color:${evCol}">${arrow}: ${formatPct(ev.changePct)} (${ev.barsCount} св.)</div>`
            );
          }

          return lines.join('');
        },
      },
      axisPointer: {
        link: [{ xAxisIndex: 'all' }],
      },
      grid: [
        { left: 16, right: 74, top: 20, height: '58%' },
        { left: 16, right: 74, top: '67%', height: '12%' },
        { left: 16, right: 74, top: '82%', height: '10%' },
      ],
      xAxis: [
        {
          type: 'category',
          gridIndex: 0,
          data: labels,
          boundaryGap: true,
          axisLine: { lineStyle: { color: '#1F2937' } },
          axisLabel: { show: false },
          axisTick: { show: false },
        },
        {
          type: 'category',
          gridIndex: 1,
          data: labels,
          boundaryGap: true,
          axisLine: { lineStyle: { color: '#1F2937' } },
          axisLabel: { show: false },
          axisTick: { show: false },
        },
        {
          type: 'category',
          gridIndex: 2,
          data: labels,
          boundaryGap: true,
          axisLine: { lineStyle: { color: '#1F2937' } },
          axisLabel: {
            color: '#64748B',
            fontFamily: 'JetBrains Mono, monospace',
            fontSize: 10,
            hideOverlap: true,
          },
          axisTick: { show: false },
        },
      ],
      yAxis: [
        {
          type: 'value',
          gridIndex: 0,
          scale: true,
          position: 'right',
          splitLine: { lineStyle: { color: 'rgba(31, 41, 55, 0.7)' } },
          axisLabel: {
            color: '#94A3B8',
            fontFamily: 'JetBrains Mono, monospace',
            fontSize: 11,
            formatter: (v: number) => formatPrice(v),
          },
        },
        {
          type: 'value',
          gridIndex: 1,
          position: 'right',
          splitNumber: 2,
          splitLine: { show: false },
          axisLabel: {
            color: '#64748B',
            fontFamily: 'JetBrains Mono, monospace',
            fontSize: 10,
            formatter: (v: number) => formatVolume(v),
          },
        },
        {
          type: 'value',
          gridIndex: 2,
          position: 'right',
          splitNumber: 2,
          splitLine: { lineStyle: { color: 'rgba(31, 41, 55, 0.5)' } },
          axisLabel: {
            color: '#64748B',
            fontFamily: 'JetBrains Mono, monospace',
            fontSize: 10,
            formatter: (v: number) => `${v.toFixed(1)}%`,
          },
        },
      ],
      dataZoom: [
        {
          type: 'inside',
          xAxisIndex: [0, 1, 2],
          start: startPct,
          end: endPct,
        },
        {
          type: 'slider',
          xAxisIndex: [0, 1, 2],
          bottom: 4,
          height: 18,
          start: startPct,
          end: endPct,
          borderColor: '#1F2937',
          backgroundColor: '#0B1120',
          fillerColor: 'rgba(245, 158, 11, 0.14)',
          handleStyle: { color: '#F59E0B', borderColor: '#F59E0B' },
          moveHandleStyle: { color: '#475569' },
          textStyle: { color: '#64748B', fontFamily: 'JetBrains Mono, monospace', fontSize: 10 },
          dataBackground: {
            lineStyle: { color: '#334155' },
            areaStyle: { color: '#1E293B' },
          },
        },
      ],
      series: [
        {
          name: ticker,
          type: 'candlestick',
          xAxisIndex: 0,
          yAxisIndex: 0,
          data: ohlc,
          itemStyle: {
            color: '#10B981',
            color0: '#EF4444',
            borderColor: '#10B981',
            borderColor0: '#EF4444',
          },
          markArea: {
            silent: true,
            data: markAreaData as never,
          },
          markPoint: {
            silent: true,
            data: markPointData as never,
          },
        },
        {
          name: 'Объём',
          type: 'bar',
          xAxisIndex: 1,
          yAxisIndex: 1,
          data: volumes,
          barMaxWidth: 10,
        },
        {
          name: 'ATR %',
          type: 'line',
          xAxisIndex: 2,
          yAxisIndex: 2,
          data: atrData,
          showSymbol: false,
          lineStyle: { color: '#38BDF8', width: 1.5 },
          areaStyle: { color: 'rgba(56, 189, 248, 0.08)' },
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
                  formatter: `ATR ${analysis.atrThresholdPct.toFixed(2)}%`,
                },
                data: [{ yAxis: Number(analysis.atrThresholdPct.toFixed(3)) }],
              }
            : undefined,
        },
      ],
    };

    chart.setOption(option, true);
  }, [candles, analysis, labels, ticker, focus, showMoves, showClusters, showVolRegimes, eventByEndIdx]);

  const lastCandle = candles[candles.length - 1];
  const prevCandle = candles.length > 1 ? candles[candles.length - 2] : lastCandle;
  const lastChangePct =
    lastCandle && prevCandle && prevCandle.close > 0
      ? ((lastCandle.close - prevCandle.close) / prevCandle.close) * 100
      : 0;

  return (
    <div className="flex flex-col rounded-lg border border-slate-800 bg-[#111827] overflow-hidden">
      {/* Панель управления слоями графика */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-2.5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 min-w-0">
          <span className="font-mono text-sm font-semibold text-slate-50">{ticker}</span>
          {lastCandle && (
            <>
              <span className="font-mono text-sm text-slate-200 tabular-nums">
                {formatPrice(lastCandle.close)}{currency ? ` ${currency}` : ''}
              </span>
              <span
                className={`font-mono text-xs font-medium tabular-nums ${
                  lastChangePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {lastChangePct >= 0 ? '▲' : '▼'} {formatPct(lastChangePct)}
              </span>
            </>
          )}
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            {analysis.summary.dateFrom} — {analysis.summary.dateTo}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {focus ? (
            <div className="flex items-center gap-2 rounded bg-amber-500/15 px-2.5 py-1 text-xs text-amber-300">
              <span className="truncate max-w-[260px]">Фокус: {focus.label}</span>
              <button
                type="button"
                onClick={onClearFocus}
                className="inline-flex items-center gap-1 font-medium text-amber-200 hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
                Сбросить
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1 rounded-md bg-slate-900 p-0.5">
              <button
                type="button"
                onClick={() => setShowMoves((v) => !v)}
                className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  showMoves ? 'bg-slate-800 text-emerald-300' : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                Зоны импульсов
              </button>
              <button
                type="button"
                onClick={() => setShowClusters((v) => !v)}
                className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  showClusters ? 'bg-slate-800 text-amber-300' : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                Кластеры
              </button>
              <button
                type="button"
                onClick={() => setShowVolRegimes((v) => !v)}
                className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  showVolRegimes ? 'bg-slate-800 text-sky-300' : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                Режимы ATR
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Канвас свечного графика */}
      <div ref={chartContainerRef} className="h-[460px] w-full xl:h-[520px]" />

      {/* Тихая легенда под графиком */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-slate-800/80 px-4 py-2 text-[11px] text-slate-400">
        <span><span className="text-emerald-400">▲</span> Рост от порога</span>
        <span><span className="text-rose-400">▼</span> Падение от порога</span>
        <span><span className="text-amber-400">▭</span> Пунктир — кластер частых движений</span>
        <span><span className="text-sky-400">—</span> Линия ATR% и порог высокой волатильности</span>
      </div>
    </div>
  );
};
