import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpRight, Search } from 'lucide-react';
import { formatPct, formatPrice, formatVolume } from '../lib/analytics';
import type { HighlightFocus, MoveEvent } from '../types/market';

interface JournalViewProps {
  events: MoveEvent[];
  onFocusOnChart: (focus: HighlightFocus) => void;
}

type SortKey = 'date' | 'changePct' | 'absChangePct' | 'barsCount' | 'volumeSum' | 'atrRatio';

export const JournalView: React.FC<JournalViewProps> = ({ events, onFocusOnChart }) => {
  const [query, setQuery] = useState('');
  const [dirFilter, setDirFilter] = useState<'all' | 'up' | 'down'>('all');
  const [sortKey, setSortKey] = useState<SortKey>('date');
  const [sortDesc, setSortDesc] = useState(true);
  const [limit, setLimit] = useState(100);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = events.filter((e) => {
      if (dirFilter !== 'all' && e.direction !== dirFilter) return false;
      if (q && !e.mskStart.label.toLowerCase().includes(q) && !e.mskEnd.label.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    list.sort((a, b) => {
      let diff = 0;
      switch (sortKey) {
        case 'date':
          diff = a.endIndex - b.endIndex;
          break;
        case 'changePct':
          diff = a.changePct - b.changePct;
          break;
        case 'absChangePct':
          diff = a.absChangePct - b.absChangePct;
          break;
        case 'barsCount':
          diff = a.barsCount - b.barsCount;
          break;
        case 'volumeSum':
          diff = a.volumeSum - b.volumeSum;
          break;
        case 'atrRatio':
          diff = a.atrRatio - b.atrRatio;
          break;
      }
      return sortDesc ? -diff : diff;
    });

    return list;
  }, [events, query, dirFilter, sortKey, sortDesc]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDesc((v) => !v);
    } else {
      setSortKey(key);
      setSortDesc(true);
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return null;
    return sortDesc ? <ArrowDown className="h-3 w-3 inline ml-1" /> : <ArrowUp className="h-3 w-3 inline ml-1" />;
  };

  const visible = filtered.slice(0, limit);

  return (
    <div className="rounded-lg border border-slate-800 bg-[#111827] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(100);
              }}
              placeholder="Фильтр по дате (напр. 2025)"
              className="w-56 rounded-md border border-slate-800 bg-slate-950/70 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-500/60 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1 rounded-md bg-slate-900 p-0.5">
            {(
              [
                { id: 'all', label: 'Все' },
                { id: 'up', label: '▲ Рост' },
                { id: 'down', label: '▼ Падение' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setDirFilter(opt.id);
                  setLimit(100);
                }}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  dirFilter === opt.id
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <span className="font-mono text-xs text-slate-400 tabular-nums">
          Показано {visible.length} из {filtered.length}
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[780px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
              <th className="px-4 py-2.5">
                <button type="button" onClick={() => toggleSort('date')} className="hover:text-slate-100 cursor-pointer whitespace-nowrap">
                  Период (МСК){renderSortIcon('date')}
                </button>
              </th>
              <th className="px-3 py-2.5">Направление</th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort('changePct')} className="hover:text-slate-100 cursor-pointer whitespace-nowrap">
                  Изм. %{renderSortIcon('changePct')}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort('absChangePct')} className="hover:text-slate-100 cursor-pointer whitespace-nowrap">
                  Амплитуда{renderSortIcon('absChangePct')}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">Цена (начало → конец)</th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort('barsCount')} className="hover:text-slate-100 cursor-pointer whitespace-nowrap">
                  Свечей{renderSortIcon('barsCount')}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort('volumeSum')} className="hover:text-slate-100 cursor-pointer whitespace-nowrap">
                  Объём{renderSortIcon('volumeSum')}
                </button>
              </th>
              <th className="px-3 py-2.5 text-right">
                <button type="button" onClick={() => toggleSort('atrRatio')} className="hover:text-slate-100 cursor-pointer whitespace-nowrap">
                  × ATR{renderSortIcon('atrRatio')}
                </button>
              </th>
              <th className="px-4 py-2.5 text-right">График</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {visible.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                  По заданным фильтрам события не найдены.
                </td>
              </tr>
            ) : (
              visible.map((ev) => (
                <tr
                  key={ev.id}
                  onClick={() =>
                    onFocusOnChart({
                      id: ev.id,
                      label: `${ev.mskStart.label} — ${ev.mskEnd.label} (${formatPct(ev.changePct)})`,
                      ranges: [
                        {
                          startIndex: ev.startIndex,
                          endIndex: ev.endIndex,
                          color: ev.direction,
                          label: formatPct(ev.changePct),
                        },
                      ],
                      zoomToRange: { startIndex: ev.startIndex, endIndex: ev.endIndex },
                    })
                  }
                  className="h-10 cursor-pointer transition-colors hover:bg-slate-800/50"
                >
                  <td className="px-4 py-2 font-mono text-[11px] text-slate-200 whitespace-nowrap tabular-nums">
                    {ev.mskStart.label === ev.mskEnd.label
                      ? ev.mskEnd.label
                      : `${ev.mskStart.label} → ${ev.mskEnd.label}`}
                  </td>
                  <td
                    className={`px-3 py-2 font-medium whitespace-nowrap ${
                      ev.direction === 'up' ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {ev.direction === 'up' ? '▲ Рост' : '▼ Падение'}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-mono font-semibold tabular-nums ${
                      ev.direction === 'up' ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {formatPct(ev.changePct)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-slate-200 tabular-nums">
                    {ev.absChangePct.toFixed(2)}%
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-slate-400 tabular-nums whitespace-nowrap">
                    {formatPrice(ev.startPrice)} → <span className="text-slate-200">{formatPrice(ev.endPrice)}</span>
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-slate-300 tabular-nums">
                    {ev.barsCount}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-slate-400 tabular-nums">
                    {formatVolume(ev.volumeSum)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-amber-400 tabular-nums">
                    {ev.atrRatio.toFixed(2)}×
                  </td>
                  <td className="px-4 py-2 text-right">
                    <span className="inline-flex items-center gap-0.5 text-amber-400">
                      Перейти
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {filtered.length > limit && (
        <div className="border-t border-slate-800 px-4 py-2.5 text-center">
          <button
            type="button"
            onClick={() => setLimit((l) => l + 100)}
            className="text-xs font-medium text-amber-400 hover:text-amber-300 cursor-pointer"
          >
            Показать ещё ({filtered.length - limit})
          </button>
        </div>
      )}
    </div>
  );
};
