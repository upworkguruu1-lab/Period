import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Menu, Upload } from 'lucide-react';
import { CandlestickChart } from './components/CandlestickChart';
import { ClustersView } from './components/ClustersView';
import { JournalView } from './components/JournalView';
import { SeasonalityView } from './components/SeasonalityView';
import { Sidebar } from './components/Sidebar';
import { formatPct, runAnalysis } from './lib/analytics';
import { exportActiveTabCsv, parseCandlesCsv } from './lib/csv';
import { DEFAULT_ANALYSIS_PARAMS, TIMEFRAME_OPTIONS } from './types/market';
import type {
  AnalysisParams,
  AppTab,
  Candle,
  CandleIntervalKey,
  HighlightFocus,
  Instrument,
  InstrumentType,
} from './types/market';

const STORAGE_WATCHLIST_KEY = 'mospattern_watchlist_v1';
const STORAGE_PARAMS_KEY = 'mospattern_params_v1';
const STORAGE_TF_KEY = 'mospattern_tf_v1';

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [apiConfigured, setApiConfigured] = useState<boolean | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('chart');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [instrumentType, setInstrumentType] = useState<InstrumentType>('share');
  const [searchQuery, setSearchQuery] = useState('');
  const [instruments, setInstruments] = useState<Instrument[]>([]);
  const [instrumentsLoading, setInstrumentsLoading] = useState(false);
  const [instrumentsError, setInstrumentsError] = useState<string | null>(null);

  const [watchlist, setWatchlist] = useState<Instrument[]>(() =>
    loadJson<Instrument[]>(STORAGE_WATCHLIST_KEY, [])
  );
  const [selectedInstrument, setSelectedInstrument] = useState<Instrument | null>(null);

  const [timeframe, setTimeframe] = useState<CandleIntervalKey>(() =>
    loadJson<CandleIntervalKey>(STORAGE_TF_KEY, 'CANDLE_INTERVAL_DAY')
  );
  const [lookbackDays, setLookbackDays] = useState<number>(() => {
    const savedTf = loadJson<CandleIntervalKey>(STORAGE_TF_KEY, 'CANDLE_INTERVAL_DAY');
    return TIMEFRAME_OPTIONS.find((t) => t.key === savedTf)?.defaultLookbackDays ?? 1095;
  });

  const [params, setParams] = useState<AnalysisParams>(() => ({
    ...DEFAULT_ANALYSIS_PARAMS,
    ...loadJson<Partial<AnalysisParams>>(STORAGE_PARAMS_KEY, {}),
  }));

  const [candles, setCandles] = useState<Candle[]>([]);
  const [candlesLoading, setCandlesLoading] = useState(false);
  const [candlesError, setCandlesError] = useState<string | null>(null);
  const [candlesTruncated, setCandlesTruncated] = useState(false);

  const [focus, setFocus] = useState<HighlightFocus | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const emptyFileInputRef = useRef<HTMLInputElement>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  // Сохранение пользовательских предпочтений в localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_WATCHLIST_KEY, JSON.stringify(watchlist));
    } catch {
      // ignore quota errors
    }
  }, [watchlist]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PARAMS_KEY, JSON.stringify(params));
    } catch {
      // ignore
    }
  }, [params]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_TF_KEY, JSON.stringify(timeframe));
    } catch {
      // ignore
    }
  }, [timeframe]);

  // Проверка наличия серверного токена Т-Инвестиции
  useEffect(() => {
    fetch('/api/health')
      .then((res) => res.json() as Promise<{ configured: boolean }>)
      .then((data) => setApiConfigured(Boolean(data.configured)))
      .catch(() => setApiConfigured(false));
  }, []);

  // Загрузка списка инструментов через серверный прокси
  useEffect(() => {
    if (apiConfigured !== true) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setInstrumentsLoading(true);
      setInstrumentsError(null);
      try {
        const sp = new URLSearchParams({ type: instrumentType, q: searchQuery });
        const res = await fetch(`/api/instruments?${sp.toString()}`, {
          signal: controller.signal,
        });
        const data = (await res.json()) as { instruments?: Instrument[]; error?: string };
        if (!res.ok) {
          throw new Error(data.error || 'Не удалось загрузить инструменты');
        }
        setInstruments(data.instruments ?? []);
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setInstrumentsError((err as Error).message);
      } finally {
        setInstrumentsLoading(false);
      }
    }, 220);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [apiConfigured, instrumentType, searchQuery]);

  // Загрузка исторических свечей по выбранному инструменту
  const fetchCandles = useCallback(
    async (inst: Instrument, tf: CandleIntervalKey, days: number) => {
      if (inst.source === 'csv') return;
      setCandlesLoading(true);
      setCandlesError(null);
      setCandlesTruncated(false);
      setFocus(null);

      try {
        const to = new Date();
        const from = new Date(to.getTime() - days * 24 * 60 * 60 * 1000);

        const res = await fetch('/api/candles', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            instrumentId: inst.uid || inst.figi,
            interval: tf,
            from: from.toISOString(),
            to: to.toISOString(),
          }),
        });
        const data = (await res.json()) as {
          candles?: Candle[];
          truncated?: boolean;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Ошибка загрузки свечей');
        }
        const loaded = data.candles ?? [];
        setCandles(loaded);
        setCandlesTruncated(Boolean(data.truncated));
        if (loaded.length === 0) {
          setCandlesError('За выбранный период нет доступных свечей по этому инструменту.');
        }
      } catch (err) {
        setCandles([]);
        setCandlesError((err as Error).message);
      } finally {
        setCandlesLoading(false);
      }
    },
    []
  );

  const handleSelectInstrument = useCallback(
    (inst: Instrument) => {
      const apiInst: Instrument = { ...inst, source: 'api' };
      setSelectedInstrument(apiInst);
      fetchCandles(apiInst, timeframe, lookbackDays);
    },
    [fetchCandles, timeframe, lookbackDays]
  );

  const handleTimeframeChange = useCallback(
    (nextTf: CandleIntervalKey) => {
      setTimeframe(nextTf);
      const tfMeta = TIMEFRAME_OPTIONS.find((t) => t.key === nextTf);
      const nextDays = tfMeta
        ? Math.min(lookbackDays, tfMeta.maxLookbackDays) === lookbackDays && lookbackDays >= 7
          ? lookbackDays
          : tfMeta.defaultLookbackDays
        : lookbackDays;
      setLookbackDays(nextDays);
      if (selectedInstrument && selectedInstrument.source !== 'csv') {
        fetchCandles(selectedInstrument, nextTf, nextDays);
      }
    },
    [lookbackDays, selectedInstrument, fetchCandles]
  );

  const handleLookbackChange = useCallback(
    (days: number) => {
      setLookbackDays(days);
      if (selectedInstrument && selectedInstrument.source !== 'csv') {
        fetchCandles(selectedInstrument, timeframe, days);
      }
    },
    [selectedInstrument, timeframe, fetchCandles]
  );

  const handleToggleWatchlist = useCallback((inst: Instrument) => {
    setWatchlist((prev) => {
      const exists = prev.some((w) => w.uid === inst.uid);
      if (exists) return prev.filter((w) => w.uid !== inst.uid);
      return [inst, ...prev].slice(0, 30);
    });
  }, []);

  const handleUploadCsv = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const { candles: parsed, tickerHint } = parseCandlesCsv(text);
        const label = tickerHint || file.name.replace(/\.(csv|txt)$/i, '').toUpperCase().slice(0, 16);
        setSelectedInstrument({
          uid: `csv-${Date.now()}`,
          figi: label,
          ticker: label,
          name: `Импорт CSV: ${file.name}`,
          type: 'share',
          currency: '',
          lot: 1,
          classCode: 'CSV',
          exchange: 'FILE',
          source: 'csv',
        });
        setCandles(parsed);
        setCandlesError(null);
        setCandlesTruncated(false);
        setFocus(null);
        setActiveTab('chart');
        showToast(`Загружено ${parsed.length} свечей из ${file.name}`);
      } catch (err) {
        setCandlesError((err as Error).message);
      }
    },
    [showToast]
  );

  const analysis = useMemo(() => {
    if (candles.length === 0) return null;
    return runAnalysis(candles, params);
  }, [candles, params]);

  const handleFocusOnChart = useCallback((nextFocus: HighlightFocus) => {
    setFocus(nextFocus);
    setActiveTab('chart');
  }, []);

  const handleExport = () => {
    if (!analysis || !selectedInstrument) return;
    exportActiveTabCsv(selectedInstrument.ticker, activeTab, analysis);
    showToast('Файл CSV сохранён');
  };

  const navTabs: Array<{ id: AppTab; label: string }> = [
    { id: 'chart', label: 'График' },
    { id: 'seasonality', label: 'Сезонность' },
    { id: 'clusters', label: 'Кластеры' },
    { id: 'journal', label: 'Журнал' },
  ];

  const activeTickerLabel = selectedInstrument?.ticker ?? '';

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#0B1120] text-slate-100">
      {/* Верхняя панель: ровно 3 зоны */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-8 border-b border-slate-800 bg-[#0F172A] px-4 lg:px-6">
        {/* Зона 1: Wordmark */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 lg:hidden cursor-pointer"
            aria-label="Открыть панель параметров"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span className="text-base font-bold tracking-tight text-slate-50 whitespace-nowrap shrink-0">
            МосПаттерн
          </span>
        </div>

        {/* Зона 2: 4 однострочные текстовые вкладки */}
        <nav className="flex h-full items-center gap-6 overflow-x-auto">
          {navTabs.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`relative flex h-full items-center text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active ? 'text-slate-50' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {t.label}
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-amber-500" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Зона 3: 1 основное действие */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={handleExport}
            disabled={!analysis}
            className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-35 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Экспорт CSV
          </button>
        </div>
      </header>

      {/* Основная рабочая область */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          apiConfigured={apiConfigured}
          instrumentType={instrumentType}
          onInstrumentTypeChange={setInstrumentType}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          instruments={instruments}
          instrumentsLoading={instrumentsLoading}
          instrumentsError={instrumentsError}
          selectedInstrument={selectedInstrument}
          onSelectInstrument={handleSelectInstrument}
          watchlist={watchlist}
          onToggleWatchlist={handleToggleWatchlist}
          timeframe={timeframe}
          onTimeframeChange={handleTimeframeChange}
          lookbackDays={lookbackDays}
          onLookbackDaysChange={handleLookbackChange}
          params={params}
          onParamsChange={setParams}
          onUploadCsv={handleUploadCsv}
          onReloadCandles={() =>
            selectedInstrument && fetchCandles(selectedInstrument, timeframe, lookbackDays)
          }
          candlesLoading={candlesLoading}
          isOpenMobile={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />

        <main className="min-w-0 flex-1 overflow-y-auto px-4 py-5 lg:px-6">
          {/* Состояние загрузки */}
          {candlesLoading && (
            <div className="space-y-4">
              <div className="h-[460px] rounded-lg border border-slate-800 bg-[#111827] animate-pulse" />
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                {[0, 1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-16 rounded-lg border border-slate-800 bg-[#111827] animate-pulse" />
                ))}
              </div>
            </div>
          )}

          {/* Состояние ошибки */}
          {!candlesLoading && candlesError && candles.length === 0 && (
            <div className="mx-auto mt-12 max-w-lg rounded-lg border border-rose-900/60 bg-[#111827] p-6 text-center">
              <h2 className="text-base font-semibold text-rose-300">Не удалось загрузить котировки</h2>
              <p className="mt-2 text-sm text-slate-300">{candlesError}</p>
              <button
                type="button"
                onClick={() => emptyFileInputRef.current?.click()}
                className="mt-4 inline-flex items-center gap-2 rounded-md bg-slate-800 px-4 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700 cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                Загрузить CSV-файл
              </button>
              <input
                ref={emptyFileInputRef}
                type="file"
                accept=".csv,.txt"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    handleUploadCsv(file);
                    e.target.value = '';
                  }
                }}
                className="hidden"
              />
            </div>
          )}

          {/* Начальный экран без выбранных свечей */}
          {!candlesLoading && !candlesError && candles.length === 0 && (
            <div className="mx-auto mt-10 max-w-2xl rounded-lg border border-slate-800 bg-[#111827] p-8">
              <h1 className="text-xl font-semibold text-slate-50">
                Анализ исторических закономерностей MOEX и фьючерсов
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-400">
                Терминал находит повторяющиеся движения цены от заданного порога (по умолчанию 2.0%),
                вычисляет сезонные окна по времени МСК и выделяет кластеры высокой волатильности с подсветкой на графике.
              </p>

              <div className="mt-6 border-t border-slate-800 pt-5 space-y-4">
                {apiConfigured === false ? (
                  <div className="space-y-3">
                    <h2 className="text-sm font-semibold text-slate-100">
                      Подключение API Т-Инвестиции
                    </h2>
                    <p className="text-xs leading-relaxed text-slate-400">
                      Добавьте ваш токен только для чтения в панель секретов AI Studio под именем{' '}
                      <span className="font-mono text-amber-400">T_INVEST_API_TOKEN</span> и обновите страницу.
                      Ключ хранится исключительно на сервере и не передаётся в браузер.
                    </p>
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => emptyFileInputRef.current?.click()}
                        className="inline-flex items-center gap-2 rounded-md bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 transition-colors cursor-pointer"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Загрузить свой CSV (MOEX / Finam)
                      </button>
                      <span className="text-xs text-slate-500">
                        Колонки: Date, Time, Open, High, Low, Close, Volume
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <h2 className="text-sm font-semibold text-slate-100">
                      Выберите акцию или фьючерс
                    </h2>
                    <p className="text-xs text-slate-400">
                      Используйте поиск в левой панели или выберите один из ликвидных инструментов ниже:
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {instruments.slice(0, 8).map((inst) => (
                        <button
                          key={inst.uid}
                          type="button"
                          onClick={() => handleSelectInstrument(inst)}
                          className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100 hover:border-amber-500/60 hover:text-amber-400 transition-colors cursor-pointer"
                        >
                          {inst.ticker}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <input
                ref={emptyFileInputRef}
                type="file"
                accept=".csv,.txt"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    handleUploadCsv(file);
                    e.target.value = '';
                  }
                }}
                className="hidden"
              />
            </div>
          )}

          {/* Рабочий вид с загруженными свечами и анализом */}
          {!candlesLoading && analysis && selectedInstrument && (
            <div className="space-y-5">
              {candlesTruncated && (
                <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
                  Период был автоматически ограничен допустимым числом запросов API Т-Инвестиции для выбранного таймфрейма.
                </div>
              )}

              {/* Полоса ключевой статистики (единая плоская поверхность с разделителями) */}
              <div className="grid grid-cols-2 divide-y divide-slate-800 rounded-lg border border-slate-800 bg-[#111827] sm:grid-cols-3 lg:grid-cols-6 lg:divide-x lg:divide-y-0">
                <div className="px-4 py-3">
                  <div className="text-[11px] text-slate-400">Импульсов ≥ {params.thresholdPct.toFixed(1)}%</div>
                  <div className="mt-1 flex items-baseline gap-2 font-mono tabular-nums">
                    <span className="text-lg font-semibold text-slate-50">{analysis.summary.totalEvents}</span>
                    <span className="text-[11px] text-slate-400">
                      <span className="text-emerald-400">▲{analysis.summary.upEvents}</span>
                      {' / '}
                      <span className="text-rose-400">▼{analysis.summary.downEvents}</span>
                    </span>
                  </div>
                </div>

                <div className="px-4 py-3">
                  <div className="text-[11px] text-slate-400">Доля свечей</div>
                  <div className="mt-1 font-mono text-lg font-semibold text-slate-50 tabular-nums">
                    {analysis.summary.hitRatePct.toFixed(1)}%
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                    из {analysis.summary.totalBars} баров
                  </div>
                </div>

                <div className="px-4 py-3">
                  <div className="text-[11px] text-slate-400">Средний / Медиана</div>
                  <div className="mt-1 font-mono text-lg font-semibold text-slate-50 tabular-nums">
                    {analysis.summary.avgAbsMovePct.toFixed(2)}%
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                    мед. {analysis.summary.medianAbsMovePct.toFixed(2)}%
                  </div>
                </div>

                <div className="px-4 py-3">
                  <div className="text-[11px] text-slate-400">Макс. размах</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums">
                    <span className="text-emerald-400">
                      {analysis.summary.maxUpPct > 0 ? formatPct(analysis.summary.maxUpPct) : '—'}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-rose-400">
                    {analysis.summary.maxDownPct < 0 ? formatPct(analysis.summary.maxDownPct) : '—'}
                  </div>
                </div>

                <div className="px-4 py-3">
                  <div className="text-[11px] text-slate-400">Кластеры и ATR</div>
                  <div className="mt-1 font-mono text-lg font-semibold text-amber-400 tabular-nums">
                    {analysis.summary.eventClusterCount}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                    {analysis.summary.volRegimeCount} реж. · {analysis.summary.clusterCoveragePct.toFixed(0)}% баров
                  </div>
                </div>

                <div className="px-4 py-3">
                  <div className="text-[11px] text-slate-400">Сильнейшее окно</div>
                  {analysis.summary.strongestWindow ? (
                    <button
                      type="button"
                      onClick={() => {
                        const w = analysis.summary.strongestWindow!;
                        const latest = w.highlightRanges[w.highlightRanges.length - 1];
                        handleFocusOnChart({
                          id: w.id,
                          label: `${w.label} (${w.hitCount} имп.)`,
                          ranges: w.highlightRanges.map((r) => ({
                            startIndex: r.startIndex,
                            endIndex: r.endIndex,
                            color: r.direction,
                          })),
                          zoomToRange: latest
                            ? { startIndex: latest.startIndex, endIndex: latest.endIndex }
                            : undefined,
                        });
                      }}
                      className="mt-1 text-left cursor-pointer group"
                    >
                      <div className="text-sm font-semibold text-slate-100 group-hover:text-amber-400 transition-colors truncate max-w-[160px]">
                        {analysis.summary.strongestWindow.label}
                      </div>
                      <div className="text-[11px] font-mono text-amber-400 tabular-nums">
                        {analysis.summary.strongestWindow.hitRatePct.toFixed(1)}% ({analysis.summary.strongestWindow.hitCount} раз)
                      </div>
                    </button>
                  ) : (
                    <div className="mt-1 text-sm text-slate-500">Недостаточно данных</div>
                  )}
                </div>
              </div>

              {/* Контент активной вкладки */}
              {activeTab === 'chart' && (
                <CandlestickChart
                  candles={candles}
                  analysis={analysis}
                  ticker={activeTickerLabel}
                  currency={selectedInstrument.currency}
                  focus={focus}
                  onClearFocus={() => setFocus(null)}
                />
              )}

              {activeTab === 'seasonality' && (
                <SeasonalityView
                  analysis={analysis}
                  thresholdPct={params.thresholdPct}
                  onFocusOnChart={handleFocusOnChart}
                />
              )}

              {activeTab === 'clusters' && (
                <ClustersView
                  candles={candles}
                  analysis={analysis}
                  volPercentile={params.volPercentile}
                  onFocusOnChart={handleFocusOnChart}
                />
              )}

              {activeTab === 'journal' && (
                <JournalView
                  events={analysis.events}
                  onFocusOnChart={handleFocusOnChart}
                />
              )}
            </div>
          )}
        </main>
      </div>

      {/* Короткое уведомление */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 rounded-md border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-medium text-slate-100">
          {toast}
        </div>
      )}
    </div>
  );
}
