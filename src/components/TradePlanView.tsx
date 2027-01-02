import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Search, Trash2 } from 'lucide-react';
import { formatPct } from '../lib/analytics';
import { monthDayToDoy } from '../lib/yearlySeasonality';
import type { SavedTradePlanItem } from '../types/market';

interface TradePlanViewProps {
  items: SavedTradePlanItem[];
  onRemove: (id: string) => void;
  onUpdateNote: (id: string, note: string) => void;
  onClearAll: () => void;
  onGoToYearly: () => void;
}

type SortKey = 'upcoming' | 'hitRate' | 'avgReturn' | 'threshold' | 'ticker';

interface EntryTiming {
  isActiveNow: boolean;
  daysUntil: number;
  label: string;
}

function computeNextEntry(item: SavedTradePlanItem): EntryTiming {
  const now = new Date();
  const todayDoy = monthDayToDoy(now.getMonth() + 1, now.getDate());
  const startDoy = monthDayToDoy(item.startMonth, item.startDay);
  const endDoy = monthDayToDoy(item.endMonth, item.endDay);

  const wraps = endDoy <= startDoy;
  const isActiveNow = wraps
    ? todayDoy >= startDoy || todayDoy <= endDoy
    : todayDoy >= startDoy && todayDoy <= endDoy;

  if (isActiveNow) {
    const daysLeft = wraps
      ? todayDoy <= endDoy
        ? endDoy - todayDoy
        : 365 - todayDoy + endDoy
      : endDoy - todayDoy;
    return {
      isActiveNow: true,
      daysUntil: 0,
      label: daysLeft > 0 ? `Идёт сейчас (ещё ${daysLeft} дн.)` : 'Последний день',
    };
  }

  const daysUntil = startDoy >= todayDoy ? startDoy - todayDoy : 365 - todayDoy + startDoy;
  return {
    isActiveNow: false,
    daysUntil,
    label: daysUntil === 1 ? 'Завтра' : `Через ${daysUntil} дн.`,
  };
}

export const TradePlanView: React.FC<TradePlanViewProps> = ({
  items,
  onRemove,
  onUpdateNote,
  onClearAll,
  onGoToYearly,
}) => {
  const [query, setQuery] = useState('');
  const [dirFilter, setDirFilter] = useState<'all' | 'up' | 'down'>('all');
  const [sortKey, setSortKey] = useState<SortKey>('upcoming');
  const [sortAsc, setSortAsc] = useState(true);
  const [confirmClear, setConfirmClear] = useState(false);

  const enriched = useMemo(() => {
    return items.map((item) => ({
      item,
      timing: computeNextEntry(item),
    }));
  }, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = enriched.filter(({ item }) => {
      if (dirFilter !== 'all' && item.direction !== dirFilter) return false;
      if (
        q &&
        !item.ticker.toLowerCase().includes(q) &&
        !item.label.toLowerCase().includes(q) &&
        !item.note.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    list.sort((a, b) => {
      let diff = 0;
      switch (sortKey) {
        case 'upcoming':
          diff = a.timing.daysUntil - b.timing.daysUntil;
          break;
        case 'hitRate':
          diff = a.item.hitRatePct - b.item.hitRatePct;
          break;
        case 'avgReturn': {
          const aVal = a.item.direction === 'up' ? a.item.avgReturnPct : -a.item.avgReturnPct;
          const bVal = b.item.direction === 'up' ? b.item.avgReturnPct : -b.item.avgReturnPct;
          diff = aVal - bVal;
          break;
        }
        case 'threshold':
          diff = a.item.targetThresholdPct - b.item.targetThresholdPct;
          break;
        case 'ticker':
          diff = a.item.ticker.localeCompare(b.item.ticker, 'ru');
          break;
      }
      return sortAsc ? diff : -diff;
    });

    return list;
  }, [enriched, query, dirFilter, sortKey, sortAsc]);

  const stats = useMemo(() => {
    if (items.length === 0) {
      return { total: 0, upcoming30: 0, activeNow: 0, avgHit: 0, upCount: 0, downCount: 0 };
    }
    const activeNow = enriched.filter((e) => e.timing.isActiveNow).length;
    const upcoming30 = enriched.filter((e) => !e.timing.isActiveNow && e.timing.daysUntil <= 30).length;
    const avgHit = items.reduce((s, i) => s + i.hitRatePct, 0) / items.length;
    const upCount = items.filter((i) => i.direction === 'up').length;
    const downCount = items.filter((i) => i.direction === 'down').length;
    return { total: items.length, upcoming30, activeNow, avgHit, upCount, downCount };
  }, [items, enriched]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((v) => !v);
    } else {
      setSortKey(key);
      setSortAsc(key === 'upcoming' || key === 'ticker');
    }
  };

  const sortIcon = (key: SortKey) => {
    if (sortKey !== key) return null;
    return sortAsc ? <ArrowUp className="inline h-3 w-3 ml-1" /> : <ArrowDown className="inline h-3 w-3 ml-1" />;
  };

  if (items.length === 0) {
    return (
      <div className="mx-auto mt-10 max-w-xl rounded-lg border border-slate-800 bg-[#111827] p-8 text-center">
        <h2 className="text-base font-semibold text-slate-50">
          Список целевых периодов пока пуст
        </h2>
        <p className="mt-2 text-sm text-slate-400">
          Перейдите на вкладку «По годам» и нажимайте «В план» на подходящих периодах с нужным % движения и повторяемостью, чтобы собрать удобный календарь будущих сделок.
        </p>
        <button
          type="button"
          onClick={onGoToYearly}
          className="mt-5 rounded-md bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 transition-colors cursor-pointer"
        >
          Открыть поиск «По годам»
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Сводка сохранённого плана */}
      <div className="grid grid-cols-2 divide-y divide-slate-800 rounded-lg border border-slate-800 bg-[#111827] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="px-4 py-3">
          <div className="text-[11px] text-slate-400">Сохранено периодов</div>
          <div className="mt-1 font-mono text-lg font-semibold text-slate-50 tabular-nums">
            {stats.total}
          </div>
          <div className="text-[11px] font-mono text-slate-500 tabular-nums">
            <span className="text-emerald-400">▲{stats.upCount}</span>
            {' / '}
            <span className="text-rose-400">▼{stats.downCount}</span>
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] text-slate-400">Идут прямо сейчас</div>
          <div className="mt-1 font-mono text-lg font-semibold text-amber-400 tabular-nums">
            {stats.activeNow}
          </div>
          <div className="text-[11px] text-slate-500">активные окна</div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] text-slate-400">Вход в ближайшие 30 дн.</div>
          <div className="mt-1 font-mono text-lg font-semibold text-slate-100 tabular-nums">
            {stats.upcoming30}
          </div>
          <div className="text-[11px] text-slate-500">скоро старт</div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] text-slate-400">Среднее совпадение</div>
          <div className="mt-1 font-mono text-lg font-semibold text-emerald-400 tabular-nums">
            {stats.avgHit.toFixed(0)}%
          </div>
          <div className="text-[11px] text-slate-500">по сохранённым годам</div>
        </div>
      </div>

      {/* Таблица сохранённых целевых периодов */}
      <div className="rounded-lg border border-slate-800 bg-[#111827] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Тикер, дата или заметка..."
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
                  onClick={() => setDirFilter(opt.id)}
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

          <div className="flex items-center gap-2">
            {confirmClear ? (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-rose-300">Удалить все ({items.length})?</span>
                <button
                  type="button"
                  onClick={() => {
                    onClearAll();
                    setConfirmClear(false);
                  }}
                  className="rounded bg-rose-600 px-2.5 py-1 font-medium text-white hover:bg-rose-500 cursor-pointer"
                >
                  Да
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="rounded bg-slate-800 px-2.5 py-1 text-slate-300 hover:bg-slate-700 cursor-pointer"
                >
                  Отмена
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="text-xs text-slate-500 hover:text-rose-400 transition-colors cursor-pointer"
              >
                Очистить список
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[940px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                <th className="px-4 py-2.5">
                  <button type="button" onClick={() => toggleSort('ticker')} className="hover:text-slate-100 cursor-pointer whitespace-nowrap">
                    Тикер{sortIcon('ticker')}
                  </button>
                </th>
                <th className="px-3 py-2.5">Целевой период</th>
                <th className="px-3 py-2.5">
                  <button type="button" onClick={() => toggleSort('upcoming')} className="hover:text-slate-100 cursor-pointer whitespace-nowrap">
                    Ближайший вход{sortIcon('upcoming')}
                  </button>
                </th>
                <th className="px-3 py-2.5 text-right">
                  <button type="button" onClick={() => toggleSort('threshold')} className="hover:text-slate-100 cursor-pointer whitespace-nowrap">
                    Цель %{sortIcon('threshold')}
                  </button>
                </th>
                <th className="px-3 py-2.5 text-right">
                  <button type="button" onClick={() => toggleSort('hitRate')} className="hover:text-slate-100 cursor-pointer whitespace-nowrap">
                    Совпадение{sortIcon('hitRate')}
                  </button>
                </th>
                <th className="px-3 py-2.5 text-right">
                  <button type="button" onClick={() => toggleSort('avgReturn')} className="hover:text-slate-100 cursor-pointer whitespace-nowrap">
                    Сред. / Мед.{sortIcon('avgReturn')}
                  </button>
                </th>
                <th className="px-3 py-2.5 text-right" title="Рекомендуемые Stop Loss и Take Profit">SL / TP</th>
                <th className="px-3 py-2.5 text-right">Лучший пик / Просадка</th>
                <th className="px-3 py-2.5">Заметка к сделке</th>
                <th className="px-4 py-2.5 text-right">Удалить</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                    По выбранному фильтру записей нет.
                  </td>
                </tr>
              ) : (
                filtered.map(({ item, timing }) => (
                  <tr key={item.id} className="h-11 transition-colors hover:bg-slate-800/40">
                    <td className="px-4 py-2 whitespace-nowrap">
                      <div className="font-mono font-semibold text-slate-100">{item.ticker}</div>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className="font-medium text-slate-100">{item.label}</span>
                      <span className="ml-2 font-mono text-[11px] text-slate-500 tabular-nums">
                        {item.durationDays} дн.
                      </span>
                    </td>
                    <td
                      className={`px-3 py-2 font-mono text-[11px] whitespace-nowrap tabular-nums ${
                        timing.isActiveNow
                          ? 'text-amber-400 font-semibold'
                          : timing.daysUntil <= 30
                            ? 'text-slate-100'
                            : 'text-slate-400'
                      }`}
                    >
                      {timing.label}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                        item.direction === 'up' ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {item.direction === 'up'
                        ? `▲ ≥ +${item.targetThresholdPct.toFixed(1)}%`
                        : `▼ ≤ -${item.targetThresholdPct.toFixed(1)}%`}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className="font-semibold text-slate-100">{item.hitRatePct.toFixed(0)}%</span>
                      <span className="ml-1.5 text-slate-500">
                        ({item.yearsMatched}/{item.yearsTotal})
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className={item.avgReturnPct >= 0 ? 'text-emerald-400 font-medium' : 'text-rose-400 font-medium'}>
                        {formatPct(item.avgReturnPct)}
                      </span>
                      <span className="mx-1 text-slate-600">/</span>
                      <span className="text-slate-300">{formatPct(item.medianReturnPct)}</span>
                    </td>
                    <td
                      className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap"
                      title={
                        item.riskRewardRatio !== undefined
                          ? `Соотношение риск / прибыль 1 : ${item.riskRewardRatio.toFixed(2)}`
                          : 'Сохранено до появления расчёта SL/TP'
                      }
                    >
                      {item.recommendedSlPct !== undefined && item.recommendedTpPct !== undefined ? (
                        <>
                          <span className="text-rose-400">{item.recommendedSlPct.toFixed(1)}%</span>
                          <span className="mx-1 text-slate-600">/</span>
                          <span className="text-emerald-400">+{item.recommendedTpPct.toFixed(1)}%</span>
                        </>
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className="text-emerald-400">+{item.avgMfePct.toFixed(1)}%</span>
                      <span className="mx-1 text-slate-600">/</span>
                      <span className="text-rose-400">{item.worstMaePct.toFixed(1)}%</span>
                    </td>
                    <td className="px-3 py-1.5 min-w-[180px]">
                      <input
                        type="text"
                        value={item.note}
                        onChange={(e) => onUpdateNote(item.id, e.target.value)}
                        placeholder="Стоп, объём, идея..."
                        className="w-full rounded border border-transparent bg-transparent px-2 py-1 text-xs text-slate-200 placeholder:text-slate-600 hover:border-slate-700 focus:border-amber-500/60 focus:bg-slate-950 focus:outline-none"
                      />
                    </td>
                    <td className="px-4 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => onRemove(item.id)}
                        className="rounded p-1.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400 transition-colors cursor-pointer"
                        aria-label={`Удалить ${item.ticker} ${item.label}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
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
