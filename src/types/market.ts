export type InstrumentType = 'share' | 'future';

export interface Instrument {
  uid: string;
  figi: string;
  ticker: string;
  name: string;
  type: InstrumentType;
  currency: string;
  lot: number;
  classCode: string;
  exchange: string;
  expirationDate?: string;
  basicAsset?: string;
  source?: 'api' | 'csv';
}

export interface Candle {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type CandleIntervalKey =
  | 'CANDLE_INTERVAL_1_MIN'
  | 'CANDLE_INTERVAL_5_MIN'
  | 'CANDLE_INTERVAL_15_MIN'
  | 'CANDLE_INTERVAL_30_MIN'
  | 'CANDLE_INTERVAL_HOUR'
  | 'CANDLE_INTERVAL_2_HOUR'
  | 'CANDLE_INTERVAL_4_HOUR'
  | 'CANDLE_INTERVAL_DAY'
  | 'CANDLE_INTERVAL_WEEK'
  | 'CANDLE_INTERVAL_MONTH';

export interface TimeframeOption {
  key: CandleIntervalKey;
  label: string;
  shortLabel: string;
  isIntraday: boolean;
  defaultLookbackDays: number;
  maxLookbackDays: number;
}

export const TIMEFRAME_OPTIONS: TimeframeOption[] = [
  { key: 'CANDLE_INTERVAL_1_MIN', label: '1 минута', shortLabel: '1м', isIntraday: true, defaultLookbackDays: 5, maxLookbackDays: 30 },
  { key: 'CANDLE_INTERVAL_5_MIN', label: '5 минут', shortLabel: '5м', isIntraday: true, defaultLookbackDays: 21, maxLookbackDays: 180 },
  { key: 'CANDLE_INTERVAL_15_MIN', label: '15 минут', shortLabel: '15м', isIntraday: true, defaultLookbackDays: 60, maxLookbackDays: 365 },
  { key: 'CANDLE_INTERVAL_30_MIN', label: '30 минут', shortLabel: '30м', isIntraday: true, defaultLookbackDays: 90, maxLookbackDays: 365 },
  { key: 'CANDLE_INTERVAL_HOUR', label: '1 час', shortLabel: '1ч', isIntraday: true, defaultLookbackDays: 180, maxLookbackDays: 1800 },
  { key: 'CANDLE_INTERVAL_2_HOUR', label: '2 часа', shortLabel: '2ч', isIntraday: true, defaultLookbackDays: 365, maxLookbackDays: 1800 },
  { key: 'CANDLE_INTERVAL_4_HOUR', label: '4 часа', shortLabel: '4ч', isIntraday: true, defaultLookbackDays: 365, maxLookbackDays: 1800 },
  { key: 'CANDLE_INTERVAL_DAY', label: '1 день', shortLabel: '1д', isIntraday: false, defaultLookbackDays: 1095, maxLookbackDays: 3650 },
  { key: 'CANDLE_INTERVAL_WEEK', label: '1 неделя', shortLabel: '1нед', isIntraday: false, defaultLookbackDays: 1825, maxLookbackDays: 5475 },
  { key: 'CANDLE_INTERVAL_MONTH', label: '1 месяц', shortLabel: '1мес', isIntraday: false, defaultLookbackDays: 3650, maxLookbackDays: 7300 },
];

export type DetectionMode = 'close_to_close' | 'bar_range' | 'rolling_window';
export type DirectionFilter = 'both' | 'up' | 'down';

export interface AnalysisParams {
  thresholdPct: number; // 0.5 .. 20
  direction: DirectionFilter;
  mode: DetectionMode;
  windowBars: number; // for rolling_window (2..30)
  clusterGapBars: number; // max gap between move events to merge into a cluster
  minClusterEvents: number; // min moves in a cluster
  atrPeriod: number; // default 14
  volPercentile: number; // 65..95
}

export const DEFAULT_ANALYSIS_PARAMS: AnalysisParams = {
  thresholdPct: 2.0,
  direction: 'both',
  mode: 'close_to_close',
  windowBars: 5,
  clusterGapBars: 7,
  minClusterEvents: 2,
  atrPeriod: 14,
  volPercentile: 80,
};

export interface MskParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  weekday: number; // 0=Пн .. 6=Вс
  hour: number; // 0..23
  minute: number;
  dateKey: string; // YYYY-MM-DD
  label: string;
}

export interface MoveEvent {
  id: string;
  startIndex: number;
  endIndex: number;
  startTime: string;
  endTime: string;
  direction: 'up' | 'down';
  changePct: number; // signed (+2.4 or -3.1)
  absChangePct: number;
  startPrice: number;
  endPrice: number;
  barsCount: number;
  volumeSum: number;
  atrRatio: number; // range relative to rolling ATR%
  mskStart: MskParts;
  mskEnd: MskParts;
}

export type SeasonalityGroup = 'month' | 'weekday' | 'dayOfMonth' | 'hour' | 'halfDecade';

export interface SeasonalWindow {
  id: string;
  group: SeasonalityGroup;
  key: string;
  label: string;
  sortOrder: number;
  totalSamples: number;
  hitCount: number;
  hitRatePct: number;
  upCount: number;
  downCount: number;
  avgAbsMovePct: number;
  medianAbsMovePct: number;
  avgSignedMovePct: number;
  maxUpPct: number;
  maxDownPct: number;
  dominantDirection: 'up' | 'down' | 'mixed';
  yearsObserved: number;
  eventIds: string[];
  /** Индексы свечей (диапазоны) для подсветки всех повторений на графике */
  highlightRanges: Array<{ startIndex: number; endIndex: number; direction: 'up' | 'down' }>;
}

export interface HeatmapMatrix {
  title: string;
  xLabels: string[];
  yLabels: string[];
  /** [xIdx, yIdx, hitRatePct, hitCount, totalSamples, avgSignedPct, dominantDir] */
  cells: Array<{
    x: number;
    y: number;
    hitRatePct: number;
    hitCount: number;
    totalSamples: number;
    avgSignedPct: number;
    avgAbsPct: number;
    upCount: number;
    downCount: number;
    eventIds: string[];
    label: string;
  }>;
}

export interface VolatilityCluster {
  id: string;
  kind: 'event_cluster' | 'volatility_regime';
  label: string;
  startIndex: number;
  endIndex: number;
  startTime: string;
  endTime: string;
  barsCount: number;
  eventCount: number;
  upCount: number;
  downCount: number;
  netChangePct: number;
  maxMovePct: number;
  cumulativeAbsMovePct: number;
  avgAtrPct: number;
  peakAtrPct: number;
  atrMultiplier: number;
  densityPer10Bars: number;
  dominantDirection: 'up' | 'down' | 'mixed';
  eventIds: string[];
}

export interface SummaryStats {
  totalBars: number;
  dateFrom: string;
  dateTo: string;
  yearsSpan: number;
  totalEvents: number;
  upEvents: number;
  downEvents: number;
  hitRatePct: number;
  avgAbsMovePct: number;
  medianAbsMovePct: number;
  maxUpPct: number;
  maxDownPct: number;
  avgAtrPct: number;
  atrThresholdPct: number;
  eventClusterCount: number;
  volRegimeCount: number;
  clusterCoveragePct: number;
  strongestWindow: SeasonalWindow | null;
}

export interface AnalysisResult {
  events: MoveEvent[];
  atrPctSeries: number[];
  atrThresholdPct: number;
  baselineAtrPct: number;
  byMonth: SeasonalWindow[];
  byWeekday: SeasonalWindow[];
  byDayOfMonth: SeasonalWindow[];
  byHour: SeasonalWindow[];
  byDayRange: SeasonalWindow[]; // 1-5, 6-10, 11-15, 16-20, 21-25, 26-31
  topWindows: SeasonalWindow[];
  primaryHeatmap: HeatmapMatrix;
  secondaryHeatmap: HeatmapMatrix;
  eventClusters: VolatilityCluster[];
  volRegimes: VolatilityCluster[];
  summary: SummaryStats;
  isIntraday: boolean;
}

export interface HighlightFocus {
  id: string;
  label: string;
  ranges: Array<{
    startIndex: number;
    endIndex: number;
    color: 'up' | 'down' | 'vol';
    label?: string;
  }>;
  zoomToRange?: { startIndex: number; endIndex: number };
}

export type AppTab = 'chart' | 'seasonality' | 'clusters' | 'journal';
