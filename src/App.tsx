import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Menu, Upload } from 'lucide-react';
import { CandlestickChart } from './components/CandlestickChart';
import { ClustersView } from './components/ClustersView';
import { JournalView } from './components/JournalView';
import { SeasonalityView } from './components/SeasonalityView';
import { Sidebar } from './components/Sidebar';
import { TradePlanView } from './components/TradePlanView';
import { YearlyPatternsView } from './components/YearlyPatternsView';
import { formatPct, runAnalysis } from './lib/analytics';
import { exportActiveTabCsv, parseCandlesCsv } from './lib/csv';
import {
  aggregateToDaily,
  computeAvailableYears,
  resolveEffectiveMinYears,
  scanYearlyPatterns,
} from './lib/yearlySeasonality';
import {
  DEFAULT_ANALYSIS_PARAMS,
  DEFAULT_YEARLY_PARAMS,
  TIMEFRAME_OPTIONS,
} from './types/market';
import type {
  AnalysisParams,
  AppTab,
  Candle,
  CandleIntervalKey,
  FuturesHistoryMode,
  HighlightFocus,
  Instrument,
  InstrumentType,
  SavedTradePlanItem,
  StitchMeta,
  YearlyPattern,
  YearlyScanParams,
} from './types/market';

const STORAGE_WATCHLIST_KEY = 'mospattern_watchlist_v1';
const STORAGE_PARAMS_KEY = 'mospattern_params_v1';
const STORAGE_TF_KEY = 'mospattern_tf_v1';
const STORAGE_YEARLY_KEY = 'mospattern_yearly_v1';
const STORAGE_FUT_MODE_KEY = 'mospattern_fut_mode_v1';
const STORAGE_PLAN_KEY = 'mospattern_trade_plan_v1';

function makePlanKey(ticker: string, p: YearlyPattern, thresholdPct: number): string {
  return `${ticker}|${p.direction}|${p.startMonth}-${p.startDay}|${p.endMonth}-${p.endDay}|${thresholdPct.toFixed(1)}`;
}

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
  const [activeTab, setActiveTab] = useState<AppTab>('yearly');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [instrumentType, setInstrumentType] = useState<InstrumentType>('share');
  const [futuresHistoryMode, setFuturesHistoryMode] = useState<FuturesHistoryMode>(() =>
    loadJson<FuturesHistoryMode>(STORAGE_FUT_MODE_KEY, 'continuous')
  );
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
    return TIMEFRAME_OPTIONS.find((t) => t.key === savedTf)?.defaultLookbackDays ?? 3650;
  });

  const [params, setParams] = useState<AnalysisParams>(() => ({
    ...DEFAULT_ANALYSIS_PARAMS,
    ...loadJson<Partial<AnalysisParams>>(STORAGE_PARAMS_KEY, {}),
  }));

  const [yearlyParams, setYearlyParams] = useState<YearlyScanParams>(() => ({
    ...DEFAULT_YEARLY_PARAMS,
    ...loadJson<Partial<YearlyScanParams>>(STORAGE_YEARLY_KEY, {}),
  }));

  const [candles, setCandles] = useState<Candle[]>([]);
  const [stitchMeta, setStitchMeta] = useState<StitchMeta | null>(null);
  const [candlesLoading, setCandlesLoading] = useState(false);
  const [candlesError, setCandlesError] = useState<string | null>(null);
  const [candlesTruncated, setCandlesTruncated] = useState(false);

  const [focus, setFocus] = useState<HighlightFocus | null>(null);
  const [tradePlan, setTradePlan] = useState<SavedTradePlanItem[]>(() =>
    loadJson<SavedTradePlanItem[]>(STORAGE_PLAN_KEY, [])
  );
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
    try { localStorage.setItem(STORAGE_WATCHLIST_KEY, JSON.stringify(watchlist)); } catch { /* ignore */ }
  }, [watchlist]);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_PARAMS_KEY, JSON.stringify(params)); } catch { /* ignore */ }
  }, [params]);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_TF_KEY, JSON.stringify(timeframe)); } catch { /* ignore */ }
  }, [timeframe]);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_YEARLY_KEY, JSON.stringify(yearlyParams)); } catch { /* ignore */ }
  }, [yearlyParams]);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_FUT_MODE_KEY, JSON.stringify(futuresHistoryMode)); } catch { /* ignore */ }
  }, [futuresHistoryMode]);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_PLAN_KEY, JSON.stringify(tradePlan)); } catch { /* ignore */ }
  }, [tradePlan]);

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

  // Загрузка исторических свечей (или склеенной серии для фьючерсов)
  const fetchCandles = useCallback(
    async (inst: Instrument, tf: CandleIntervalKey, days: number, futMode: FuturesHistoryMode) => {
      if (inst.source === 'csv') return;
      setCandlesLoading(true);
      setCandlesError(null);
      setCandlesTruncated(false);
      setStitchMeta(null);
      setFocus(null);

      try {
        const to = new Date();
        const from = new Date(to.getTime() - days * 24 * 60 * 60 * 1000);
        const tfMeta = TIMEFRAME_OPTIONS.find((t) => t.key === tf);
        const useContinuous = inst.type === 'future' && futMode === 'continuous' && !tfMeta?.isIntraday;

        const endpoint = useContinuous ? '/api/futures/continuous' : '/api/candles';
        const body = useContinuous
          ? {
              instrumentId: inst.uid || inst.figi,
              from: from.toISOString(),
              to: to.toISOString(),
            }
          : {
              instrumentId: inst.uid || inst.figi,
              interval: tf,
              from: from.toISOString(),
              to: to.toISOString(),
            };

        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = (await res.json()) as {
          candles?: Candle[];
          truncated?: boolean;
          stitchMeta?: StitchMeta;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Ошибка загрузки свечей');
        }
        const loaded = data.candles ?? [];
        setCandles(loaded);
        setCandlesTruncated(Boolean(data.truncated));
        if (data.stitchMeta) {
          setStitchMeta(data.stitchMeta);
        }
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
      fetchCandles(apiInst, timeframe, lookbackDays, futuresHistoryMode);
    },
    [fetchCandles, timeframe, lookbackDays, futuresHistoryMode]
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
        fetchCandles(selectedInstrument, nextTf, nextDays, futuresHistoryMode);
      }
    },
    [lookbackDays, selectedInstrument, fetchCandles, futuresHistoryMode]
  );

  const handleLookbackChange = useCallback(
    (days: number) => {
      setLookbackDays(days);
      if (selectedInstrument && selectedInstrument.source !== 'csv') {
        fetchCandles(selectedInstrument, timeframe, days, futuresHistoryMode);
      }
    },
    [selectedInstrument, timeframe, fetchCandles, futuresHistoryMode]
  );

  const handleFuturesModeChange = useCallback(
    (nextMode: FuturesHistoryMode) => {
      setFuturesHistoryMode(nextMode);
      if (selectedInstrument && selectedInstrument.type === 'future' && selectedInstrument.source !== 'csv') {
        fetchCandles(selectedInstrument, timeframe, lookbackDays, nextMode);
      }
    },
    [selectedInstrument, timeframe, lookbackDays, fetchCandles]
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
        setStitchMeta(null);
        setCandlesError(null);
        setCandlesTruncated(false);
        setFocus(null);
        setActiveTab('yearly');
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

  const dailyBars = useMemo(() => {
    if (candles.length === 0) return [];
    return aggregateToDaily(candles);
  }, [candles]);

  const availableYearsCount = useMemo(
    () => computeAvailableYears(dailyBars).length,
    [dailyBars]
  );

  const effectiveMinYears = useMemo(
    () => resolveEffectiveMinYears(yearlyParams.minYears, availableYearsCount),
    [yearlyParams.minYears, availableYearsCount]
  );

  const yearlyPatterns = useMemo(() => {
    if (dailyBars.length < 30) return [];
    return scanYearlyPatterns(dailyBars, yearlyParams, params.thresholdPct, params.direction);
  }, [dailyBars, yearlyParams, params.thresholdPct, params.direction]);

  const savedPlanKeys = useMemo(
    () =>
      new Set(
        tradePlan.map(
          (item) =>
            `${item.ticker}|${item.direction}|${item.startMonth}-${item.startDay}|${item.endMonth}-${item.endDay}|${item.targetThresholdPct.toFixed(1)}`
        )
      ),
    [tradePlan]
  );

  const buildPlanItem = useCallback(
    (pat: YearlyPattern): SavedTradePlanItem => {
      const ticker = selectedInstrument?.ticker ?? 'UNKNOWN';
      const instrumentName = selectedInstrument?.name ?? ticker;
      return {
        id: makePlanKey(ticker, pat, params.thresholdPct),
        ticker,
        instrumentName,
        startMonth: pat.startMonth,
        startDay: pat.startDay,
        endMonth: pat.endMonth,
        endDay: pat.endDay,
        durationDays: pat.durationDays,
        label: pat.label,
        direction: pat.direction,
        targetThresholdPct: Number(params.thresholdPct.toFixed(1)),
        yearsMatched: pat.yearsMatched,
        yearsTotal: pat.yearsTotal,
        hitRatePct: pat.hitRatePct,
        avgReturnPct: pat.avgReturnPct,
        medianReturnPct: pat.medianReturnPct,
        avgMfePct: pat.avgMfePct,
        worstMaePct: pat.worstMaePct,
        recommendedSlPct: pat.recommendedSlPct,
        recommendedTpPct: pat.recommendedTpPct,
        riskRewardRatio: pat.riskRewardRatio,
        note: '',
        savedAt: new Date().toISOString(),
      };
    },
    [selectedInstrument, params.thresholdPct]
  );

  const handleToggleSavePattern = useCallback(
    (pat: YearlyPattern) => {
      if (!selectedInstrument) return;
      const key = makePlanKey(selectedInstrument.ticker, pat, params.thresholdPct);
      setTradePlan((prev) => {
        const exists = prev.some((item) => item.id === key);
        if (exists) {
          showToast(`Удалено из плана: ${selectedInstrument.ticker} ${pat.label}`);
          return prev.filter((item) => item.id !== key);
        }
        showToast(`Добавлено в план: ${selectedInstrument.ticker} ${pat.label}`);
        return [buildPlanItem(pat), ...prev];
      });
    },
    [selectedInstrument, params.thresholdPct, buildPlanItem, showToast]
  );

  const handleSaveAllPatterns = useCallback(
    (pats: YearlyPattern[]) => {
      if (!selectedInstrument || pats.length === 0) return;
      setTradePlan((prev) => {
        const existingIds = new Set(prev.map((item) => item.id));
        const toAdd: SavedTradePlanItem[] = [];
        for (const p of pats) {
          const key = makePlanKey(selectedInstrument.ticker, p, params.thresholdPct);
          if (!existingIds.has(key)) {
            existingIds.add(key);
            toAdd.push(buildPlanItem(p));
          }
        }
        if (toAdd.length === 0) {
          showToast('Все эти периоды уже сохранены в плане');
          return prev;
        }
        showToast(`Добавлено ${toAdd.length} период(ов) в план`);
        return [...toAdd, ...prev];
      });
    },
    [selectedInstrument, params.thresholdPct, buildPlanItem, showToast]
  );

  const handleRemovePlanItem = useCallback(
    (id: string) => {
      setTradePlan((prev) => prev.filter((item) => item.id !== id));
      showToast('Период удалён из плана');
    },
    [showToast]
  );

  const handleUpdatePlanNote = useCallback((id: string, note: string) => {
    setTradePlan((prev) =>
      prev.map((item) => (item.id === id ? { ...item, note } : item))
    );
  }, []);

  const handleClearPlan = useCallback(() => {
    setTradePlan([]);
    showToast('План сделок очищен');
  }, [showToast]);

  const handleFocusOnChart = useCallback((nextFocus: HighlightFocus) => {
    setFocus(nextFocus);
    setActiveTab('chart');
  }, []);

  const canExport = Boolean(analysis) || (activeTab === 'plan' && tradePlan.length > 0);

  const handleExport = () => {
    if (!canExport) return;
    exportActiveTabCsv(
      selectedInstrument?.ticker ?? 'plan',
      activeTab,
      analysis,
      yearlyPatterns,
      params.thresholdPct,
      tradePlan
    );
    showToast('Файл CSV сохранён');
  };

  const navTabs: Array<{ id: AppTab; label: string }> = [
    { id: 'yearly', label: 'По годам' },
    { id: 'plan', label: tradePlan.length > 0 ? `План (${tradePlan.length})` : 'План' },
    { id: 'chart', label: 'График' },
    { id: 'seasonality', label: 'Календарь' },
    { id: 'clusters', label: 'Кластеры' },
    { id: 'journal', label: 'Журнал' },
  ];

  const activeTickerLabel = selectedInstrument?.ticker ?? '';
  const bestYearly = yearlyPatterns[0] ?? null;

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

        {/* Зона 2: 5 однострочных текстовых вкладок */}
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
            disabled={!canExport}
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
          futuresHistoryMode={futuresHistoryMode}
          onFuturesHistoryModeChange={handleFuturesModeChange}
          onUploadCsv={handleUploadCsv}
          onReloadCandles={() =>
            selectedInstrument &&
            fetchCandles(selectedInstrument, timeframe, lookbackDays, futuresHistoryMode)
          }
          candlesLoading={candlesLoading}
          isOpenMobile={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />

        <main className="min-w-0 flex-1 overflow-y-auto px-4 py-5 lg:px-6">
          {/* Вкладка «План» доступна всегда, даже без выбранного инструмента */}
          {activeTab === 'plan' && (
            <TradePlanView
              items={tradePlan}
              onRemove={handleRemovePlanItem}
              onUpdateNote={handleUpdatePlanNote}
              onClearAll={handleClearPlan}
              onGoToYearly={() => setActiveTab('yearly')}
            />
          )}

          {/* Состояние загрузки */}
          {activeTab !== 'plan' && candlesLoading && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="h-16 rounded-lg border border-slate-800 bg-[#111827] animate-pulse" />
                ))}
              </div>
              <div className="h-[460px] rounded-lg border border-slate-800 bg-[#111827] animate-pulse" />
              {instrumentType === 'future' && futuresHistoryMode === 'continuous' && (
                <p className="text-center text-xs text-slate-400">
                  Загружаем и склеиваем архивные серии фьючерса с поправкой цен — это может занять несколько секунд...
                </p>
              )}
            </div>
          )}

          {/* Состояние ошибки */}
          {activeTab !== 'plan' && !candlesLoading && candlesError && candles.length === 0 && (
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

          {/* Начальный экран */}
          {activeTab !== 'plan' && !candlesLoading && !candlesError && candles.length === 0 && (
            <div className="mx-auto mt-10 max-w-2xl rounded-lg border border-slate-800 bg-[#111827] p-8">
              <h1 className="text-xl font-semibold text-slate-50">
                Повторяющиеся периоды год к году на акциях и фьючерсах
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-400">
                Выберите инструмент за последние 10 лет (или включите склейку архивных серий фьючерсов),
                задайте порог движения — например, <strong className="text-slate-200">4%</strong> — и терминал найдёт календарные окна вроде
                «27 ноября — 27 декабря», где цена исторически росла или падала из года в год.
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
                    </p>
                    <button
                      type="button"
                      onClick={() => emptyFileInputRef.current?.click()}
                      className="inline-flex items-center gap-2 rounded-md bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 transition-colors cursor-pointer"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      Загрузить свой CSV (за 10+ лет)
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <h2 className="text-sm font-semibold text-slate-100">
                      Выберите акцию или фьючерс
                    </h2>
                    <p className="text-xs text-slate-400">
                      Используйте поиск в левой панели или выберите один из ликвидных инструментов:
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

          {/* Рабочий вид */}
          {activeTab !== 'plan' && !candlesLoading && analysis && selectedInstrument && (
            <div className="space-y-5">
              {candlesTruncated && (
                <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
                  Период был ограничен допустимым числом запросов API Т-Инвестиции для выбранного таймфрейма.
                </div>
              )}

              {/* Полоса ключевой статистики */}
              <div className="grid grid-cols-2 divide-y divide-slate-800 rounded-lg border border-slate-800 bg-[#111827] sm:grid-cols-3 lg:grid-cols-6 lg:divide-x lg:divide-y-0">
                <div className="px-4 py-3">
                  <div className="text-[11px] text-slate-400">Окон ≥ {yearlyParams.minHitRatePct}% лет</div>
                  <div className="mt-1 font-mono text-lg font-semibold text-amber-400 tabular-nums">
                    {yearlyPatterns.length}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                    от {effectiveMinYears} г. · база {analysis.summary.yearsSpan.toFixed(1)} г.
                  </div>
                </div>

                <div className="px-4 py-3">
                  <div className="text-[11px] text-slate-400">Лучший период (год к году)</div>
                  {bestYearly ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab('yearly')}
                      className="mt-1 text-left cursor-pointer group"
                    >
                      <div className="text-xs font-semibold text-slate-100 group-hover:text-amber-400 transition-colors whitespace-nowrap">
                        {bestYearly.label}
                      </div>
                      <div className={`text-[11px] font-mono tabular-nums ${bestYearly.direction === 'up' ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {bestYearly.yearsMatched}/{bestYearly.yearsTotal} ({bestYearly.hitRatePct.toFixed(0)}%) · {formatPct(bestYearly.avgReturnPct)}
                      </div>
                    </button>
                  ) : (
                    <div className="mt-1 text-xs text-slate-500">Нет совпадений</div>
                  )}
                </div>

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
                  <div className="text-[11px] text-slate-400">Средний / Медиана |ход|</div>
                  <div className="mt-1 font-mono text-lg font-semibold text-slate-50 tabular-nums">
                    {analysis.summary.avgAbsMovePct.toFixed(2)}%
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                    мед. {analysis.summary.medianAbsMovePct.toFixed(2)}%
                  </div>
                </div>

                <div className="px-4 py-3">
                  <div className="text-[11px] text-slate-400">Макс. размах свечи</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-emerald-400">
                    {analysis.summary.maxUpPct > 0 ? formatPct(analysis.summary.maxUpPct) : '—'}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-rose-400">
                    {analysis.summary.maxDownPct < 0 ? formatPct(analysis.summary.maxDownPct) : '—'}
                  </div>
                </div>

                <div className="px-4 py-3">
                  <div className="text-[11px] text-slate-400">Кластеры и ATR</div>
                  <div className="mt-1 font-mono text-lg font-semibold text-slate-100 tabular-nums">
                    {analysis.summary.eventClusterCount}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                    {analysis.summary.volRegimeCount} реж. · {analysis.summary.totalBars} баров
                  </div>
                </div>
              </div>

              {/* Контент активной вкладки */}
              {activeTab === 'yearly' && (
                <YearlyPatternsView
                  ticker={activeTickerLabel}
                  dailyBars={dailyBars}
                  patterns={yearlyPatterns}
                  scanParams={yearlyParams}
                  onScanParamsChange={setYearlyParams}
                  thresholdPct={params.thresholdPct}
                  direction={params.direction}
                  stitchMeta={stitchMeta}
                  onFocusOnChart={handleFocusOnChart}
                  onToast={showToast}
                  savedPlanKeys={savedPlanKeys}
                  onToggleSavePattern={handleToggleSavePattern}
                  onSaveAllPatterns={handleSaveAllPatterns}
                />
              )}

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
