import React, { useRef, useState } from 'react';
import { RefreshCw, Search, Star, Upload, X } from 'lucide-react';
import { TIMEFRAME_OPTIONS } from '../types/market';
import type {
  AnalysisParams,
  CandleIntervalKey,
  DetectionMode,
  DirectionFilter,
  FuturesHistoryMode,
  Instrument,
  InstrumentType,
} from '../types/market';

interface SidebarProps {
  apiConfigured: boolean | null;
  instrumentType: InstrumentType;
  onInstrumentTypeChange: (type: InstrumentType) => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  instruments: Instrument[];
  instrumentsLoading: boolean;
  instrumentsError: string | null;
  selectedInstrument: Instrument | null;
  onSelectInstrument: (inst: Instrument) => void;
  watchlist: Instrument[];
  onToggleWatchlist: (inst: Instrument) => void;
  timeframe: CandleIntervalKey;
  onTimeframeChange: (tf: CandleIntervalKey) => void;
  lookbackDays: number;
  onLookbackDaysChange: (days: number) => void;
  params: AnalysisParams;
  onParamsChange: (next: AnalysisParams) => void;
  futuresHistoryMode: FuturesHistoryMode;
  onFuturesHistoryModeChange: (mode: FuturesHistoryMode) => void;
  onUploadCsv: (file: File) => void;
  onReloadCandles: () => void;
  candlesLoading: boolean;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
}

const LOOKBACK_PRESETS = [
  { label: '7д', days: 7 },
  { label: '1м', days: 30 },
  { label: '3м', days: 90 },
  { label: '6м', days: 180 },
  { label: '1г', days: 365 },
  { label: '3г', days: 1095 },
  { label: '5л', days: 1825 },
  { label: '10л', days: 3650 },
  { label: '15л', days: 5475 },
];

const THRESHOLD_PRESETS = [0.5, 1, 2, 4, 5];

export const Sidebar: React.FC<SidebarProps> = ({
  apiConfigured,
  instrumentType,
  onInstrumentTypeChange,
  searchQuery,
  onSearchQueryChange,
  instruments,
  instrumentsLoading,
  instrumentsError,
  selectedInstrument,
  onSelectInstrument,
  watchlist,
  onToggleWatchlist,
  timeframe,
  onTimeframeChange,
  lookbackDays,
  onLookbackDaysChange,
  params,
  onParamsChange,
  futuresHistoryMode,
  onFuturesHistoryModeChange,
  onUploadCsv,
  onReloadCandles,
  candlesLoading,
  isOpenMobile,
  onCloseMobile,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [showWatchlistOnly, setShowWatchlistOnly] = useState(false);

  const currentTf = TIMEFRAME_OPTIONS.find((t) => t.key === timeframe) ?? TIMEFRAME_OPTIONS[7];
  const watchlistIds = new Set(watchlist.map((w) => w.uid));
  const displayedInstruments = showWatchlistOnly
    ? watchlist.filter((w) => w.type === instrumentType)
    : instruments;

  const updateParam = <K extends keyof AnalysisParams>(key: K, value: AnalysisParams[K]) => {
    onParamsChange({ ...params, [key]: value });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadCsv(file);
      e.target.value = '';
    }
  };

  const content = (
    <aside className="flex h-full w-[280px] shrink-0 flex-col border-r border-slate-800 bg-[#0F172A] text-slate-200">
      {/* Мобильный заголовок */}
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3 lg:hidden">
        <span className="text-sm font-semibold text-slate-100">Инструмент и параметры</span>
        <button
          type="button"
          onClick={onCloseMobile}
          className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          aria-label="Закрыть панель"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-6">
        {/* Блок 1: Выбор инструмента / CSV */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-300">Инструмент MOEX</h2>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400 hover:text-amber-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              Импорт CSV
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.txt"
              onChange={handleFileChange}
              className="hidden"
            />
          </div>

          <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-900 p-1">
            {(['share', 'future'] as InstrumentType[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => onInstrumentTypeChange(t)}
                className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  instrumentType === t
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {t === 'share' ? 'Акции' : 'Фьючерсы'}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setShowWatchlistOnly(false);
                onSearchQueryChange(e.target.value);
              }}
              placeholder={instrumentType === 'share' ? 'Поиск: SBER, GAZP...' : 'Поиск: Si, RI, CNY...'}
              className="w-full rounded-md border border-slate-800 bg-slate-950/70 py-1.5 pl-8 pr-7 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-500/60 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchQueryChange('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200 cursor-pointer"
                aria-label="Очистить поиск"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {watchlist.some((w) => w.type === instrumentType) && (
            <div className="flex items-center gap-3 text-xs">
              <button
                type="button"
                onClick={() => setShowWatchlistOnly(false)}
                className={`transition-colors cursor-pointer ${
                  !showWatchlistOnly ? 'text-slate-100 font-medium' : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                Все тикеры
              </button>
              <span className="text-slate-700" aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => setShowWatchlistOnly(true)}
                className={`transition-colors cursor-pointer ${
                  showWatchlistOnly ? 'text-amber-400 font-medium' : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                Избранное ({watchlist.filter((w) => w.type === instrumentType).length})
              </button>
            </div>
          )}

          <div className="max-h-48 overflow-y-auto rounded-md border border-slate-800/90 bg-slate-950/40 divide-y divide-slate-800/70">
            {instrumentsLoading ? (
              <div className="p-3 space-y-2">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-7 rounded bg-slate-800/60 animate-pulse" />
                ))}
              </div>
            ) : apiConfigured === false ? (
              <div className="p-3 text-xs leading-relaxed text-slate-400">
                Токен Т-Инвестиции (<span className="font-mono text-slate-300">T_INVEST_API_TOKEN</span>) пока не добавлен в Secrets. Вы можете загрузить свой CSV-файл выше.
              </div>
            ) : instrumentsError ? (
              <div className="p-3 text-xs leading-relaxed text-rose-400">{instrumentsError}</div>
            ) : displayedInstruments.length === 0 ? (
              <div className="p-3 text-xs text-slate-500">Инструменты не найдены</div>
            ) : (
              displayedInstruments.map((inst) => {
                const isSelected = selectedInstrument?.uid === inst.uid;
                const isFav = watchlistIds.has(inst.uid);
                return (
                  <div
                    key={inst.uid}
                    className={`flex items-center gap-2 px-2.5 py-2 transition-colors ${
                      isSelected ? 'bg-amber-500/12 text-slate-50' : 'hover:bg-slate-800/50 text-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectInstrument(inst);
                        onCloseMobile();
                      }}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="flex items-baseline gap-2">
                        <span className={`font-mono text-xs font-semibold ${isSelected ? 'text-amber-400' : 'text-slate-100'}`}>
                          {inst.ticker}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">
                          {inst.currency}
                          {inst.expirationDate ? ` · до ${inst.expirationDate.slice(2, 10)}` : ''}
                        </span>
                      </div>
                      <div className="truncate text-[11px] text-slate-400">{inst.name}</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleWatchlist(inst)}
                      className={`shrink-0 p-1 rounded hover:bg-slate-800 transition-colors cursor-pointer ${
                        isFav ? 'text-amber-400' : 'text-slate-600 hover:text-slate-300'
                      }`}
                      aria-label={isFav ? 'Убрать из избранного' : 'Добавить в избранное'}
                    >
                      <Star className="h-3.5 w-3.5" fill={isFav ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </section>

        <div className="h-px bg-slate-800" />

        {/* Блок 2: Таймфрейм и глубина истории */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-300">Таймфрейм и глубина</h2>
            {selectedInstrument && selectedInstrument.source !== 'csv' && (
              <button
                type="button"
                onClick={onReloadCandles}
                disabled={candlesLoading}
                className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-100 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`h-3 w-3 ${candlesLoading ? 'animate-spin' : ''}`} />
                Обновить
              </button>
            )}
          </div>

          <div className="grid grid-cols-5 gap-1">
            {TIMEFRAME_OPTIONS.map((tf) => (
              <button
                key={tf.key}
                type="button"
                onClick={() => onTimeframeChange(tf.key)}
                className={`rounded px-1.5 py-1.5 font-mono text-[11px] font-medium transition-colors cursor-pointer ${
                  timeframe === tf.key
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-slate-100'
                }`}
                title={tf.label}
              >
                {tf.shortLabel}
              </button>
            ))}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Период загрузки (API)</span>
              <span className="font-mono text-slate-300 tabular-nums">{lookbackDays} дн.</span>
            </div>
            <div className="grid grid-cols-5 gap-1">
              {LOOKBACK_PRESETS.map((p) => {
                const disabled = p.days > currentTf.maxLookbackDays;
                const active = lookbackDays === p.days;
                return (
                  <button
                    key={p.label}
                    type="button"
                    disabled={disabled}
                    onClick={() => onLookbackDaysChange(p.days)}
                    className={`rounded py-1 font-mono text-[10px] transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-25 ${
                      active
                        ? 'bg-slate-700 text-slate-50 font-semibold'
                        : 'bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          {instrumentType === 'future' && !currentTf.isIntraday && (
            <div className="space-y-1.5 pt-1">
              <span className="block text-[11px] text-slate-400">История фьючерсов</span>
              <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-900 p-1">
                <button
                  type="button"
                  onClick={() => onFuturesHistoryModeChange('continuous')}
                  className={`rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    futuresHistoryMode === 'continuous'
                      ? 'bg-slate-800 text-amber-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Склеить серии
                </button>
                <button
                  type="button"
                  onClick={() => onFuturesHistoryModeChange('single')}
                  className={`rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    futuresHistoryMode === 'single'
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Один контракт
                </button>
              </div>
              <p className="text-[10px] leading-snug text-slate-500">
                Склейка объединяет архивные контракты того же актива для анализа за 5–15 лет.
              </p>
            </div>
          )}
        </section>

        <div className="h-px bg-slate-800" />

        {/* Блок 3: Порог движения и направление */}
        <section className="space-y-3.5">
          <h2 className="text-xs font-semibold text-slate-300">Поиск импульсов</h2>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="threshold-input" className="text-slate-400">
                Порог движения
              </label>
              <div className="flex items-center gap-1">
                <input
                  id="threshold-input"
                  type="number"
                  min={0.5}
                  max={20}
                  step={0.1}
                  value={params.thresholdPct}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) {
                      updateParam('thresholdPct', Math.min(20, Math.max(0.5, Number(v.toFixed(1)))));
                    }
                  }}
                  className="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-right font-mono text-xs text-amber-400 tabular-nums focus:border-amber-500 focus:outline-none"
                />
                <span className="font-mono text-xs text-slate-400">%</span>
              </div>
            </div>
            <input
              type="range"
              min={0.5}
              max={10}
              step={0.1}
              value={Math.min(10, params.thresholdPct)}
              onChange={(e) => updateParam('thresholdPct', Number(e.target.value))}
              className="w-full accent-amber-500 cursor-pointer"
            />
            <div className="grid grid-cols-5 gap-1">
              {THRESHOLD_PRESETS.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => updateParam('thresholdPct', v)}
                  className={`rounded py-1 font-mono text-[10px] tabular-nums transition-colors cursor-pointer ${
                    Math.abs(params.thresholdPct - v) < 0.01
                      ? 'bg-slate-700 text-slate-50 font-semibold'
                      : 'bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                  }`}
                >
                  {v}%
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-[11px] text-slate-400">Направление</span>
            <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-900 p-1">
              {(
                [
                  { id: 'both', label: 'Оба' },
                  { id: 'up', label: '▲ Рост' },
                  { id: 'down', label: '▼ Паден.' },
                ] as Array<{ id: DirectionFilter; label: string }>
              ).map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => updateParam('direction', d.id)}
                  className={`rounded px-1.5 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    params.direction === d.id
                      ? d.id === 'up'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : d.id === 'down'
                          ? 'bg-rose-500/20 text-rose-300'
                          : 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-[11px] text-slate-400">Метод расчёта</span>
            <div className="space-y-1">
              {(
                [
                  { id: 'close_to_close', label: 'От закрытия к закрытию' },
                  { id: 'bar_range', label: 'Размах свечи (High–Low)' },
                  { id: 'rolling_window', label: 'Волна за окно N свечей' },
                ] as Array<{ id: DetectionMode; label: string }>
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => updateParam('mode', m.id)}
                  className={`w-full rounded px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                    params.mode === m.id
                      ? 'bg-slate-800 text-amber-400 font-medium'
                      : 'bg-slate-900/60 text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {params.mode === 'rolling_window' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-400">Окно поиска (свечей)</span>
                <span className="font-mono text-slate-200 tabular-nums">{params.windowBars}</span>
              </div>
              <input
                type="range"
                min={2}
                max={30}
                step={1}
                value={params.windowBars}
                onChange={(e) => updateParam('windowBars', Number(e.target.value))}
                className="w-full accent-amber-500 cursor-pointer"
              />
            </div>
          )}
        </section>

        <div className="h-px bg-slate-800" />

        {/* Блок 4: Кластеры и волатильность */}
        <section className="space-y-3">
          <h2 className="text-xs font-semibold text-slate-300">Кластеры и волатильность</h2>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">Макс. разрыв (свечей)</span>
              <span className="font-mono text-slate-200 tabular-nums">{params.clusterGapBars}</span>
            </div>
            <input
              type="range"
              min={1}
              max={25}
              step={1}
              value={params.clusterGapBars}
              onChange={(e) => updateParam('clusterGapBars', Number(e.target.value))}
              className="w-full accent-amber-500 cursor-pointer"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">Мин. импульсов в кластере</span>
              <span className="font-mono text-slate-200 tabular-nums">{params.minClusterEvents}</span>
            </div>
            <input
              type="range"
              min={2}
              max={8}
              step={1}
              value={params.minClusterEvents}
              onChange={(e) => updateParam('minClusterEvents', Number(e.target.value))}
              className="w-full accent-amber-500 cursor-pointer"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">Порог ATR (перцентиль)</span>
              <span className="font-mono text-slate-200 tabular-nums">{params.volPercentile}%</span>
            </div>
            <input
              type="range"
              min={65}
              max={95}
              step={5}
              value={params.volPercentile}
              onChange={(e) => updateParam('volPercentile', Number(e.target.value))}
              className="w-full accent-amber-500 cursor-pointer"
            />
          </div>
        </section>
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden lg:block h-full">{content}</div>
      {isOpenMobile && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/65" onClick={onCloseMobile} />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
};
