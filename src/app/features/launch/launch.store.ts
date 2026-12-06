import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  buildPaperCountPresets,
  CandleTimeframe,
  LAUNCH_API,
  LAUNCH_PRESETS,
  LaunchCustomPaper,
  LaunchOptions,
  LaunchPreset,
  LaunchPresetId,
  MarketRegime,
  MAX_INITIAL_CAPITAL_RUB,
  MAX_SESSION_PAPERS,
  MIN_INITIAL_CAPITAL_RUB,
  SessionDurationDays,
  StartMode,
  TraderKind,
} from './data/launch.models';
import { WORKSHOP_API, WorkshopAlgorithmSummary } from '../workshop/data/workshop.models';
import { STUB_MODE } from '../../core/api-mode';
import { errorMessage } from '../../core/api-problem';
import { isFeatureOpen } from '../../core/real-features';
import { formatLaunchRejection, LaunchRejectMessage } from './launch.format';

const DEFAULT_CUSTOM_START_DATE = '2024-06-03';
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

function toWeekdayMs(ms: number, minMs: number, maxMs: number): number {
  const day = new Date(ms).getUTCDay();
  let forwardShift: number;
  let backwardShift: number;
  if (day === 6) {
    forwardShift = 2 * DAY_MS;
    backwardShift = -1 * DAY_MS;
  } else if (day === 0) {
    forwardShift = 1 * DAY_MS;
    backwardShift = -2 * DAY_MS;
  } else {
    return ms;
  }
  if (ms + forwardShift <= maxMs) {
    return ms + forwardShift;
  }
  if (ms + backwardShift >= minMs) {
    return ms + backwardShift;
  }
  return ms;
}

export function pickSafeArchiveDate(
  archiveFrom?: string | null,
  archiveTo?: string | null,
  durationDays = 60,
): string {
  const from = archiveFrom && ISO_DATE_RE.test(archiveFrom) ? archiveFrom : null;
  const to = archiveTo && ISO_DATE_RE.test(archiveTo) ? archiveTo : null;
  const requiredReserveMs = Math.ceil(durationDays * 1.5) * DAY_MS;

  if (from && to && from <= to) {
    const fromMs = Date.parse(`${from}T00:00:00Z`);
    const toMs = Date.parse(`${to}T00:00:00Z`);
    const defaultMs = Date.parse(`${DEFAULT_CUSTOM_START_DATE}T00:00:00Z`);
    if (
      Number.isFinite(fromMs) &&
      Number.isFinite(toMs) &&
      Number.isFinite(defaultMs) &&
      defaultMs >= fromMs &&
      toMs - defaultMs >= requiredReserveMs
    ) {
      return DEFAULT_CUSTOM_START_DATE;
    }
    if (Number.isFinite(fromMs) && Number.isFinite(toMs)) {
      const shiftedMs = fromMs + 30 * DAY_MS;
      const candidateMs = toMs - shiftedMs >= requiredReserveMs ? shiftedMs : fromMs;
      return new Date(toWeekdayMs(candidateMs, fromMs, toMs)).toISOString().slice(0, 10);
    }
    return from;
  }
  if (from) {
    const fromMs = Date.parse(`${from}T00:00:00Z`);
    if (DEFAULT_CUSTOM_START_DATE >= from) {
      return DEFAULT_CUSTOM_START_DATE;
    }
    return Number.isFinite(fromMs)
      ? new Date(toWeekdayMs(fromMs, fromMs, Number.POSITIVE_INFINITY)).toISOString().slice(0, 10)
      : from;
  }
  if (to) {
    const toMs = Date.parse(`${to}T00:00:00Z`);
    const defaultMs = Date.parse(`${DEFAULT_CUSTOM_START_DATE}T00:00:00Z`);
    if (Number.isFinite(toMs) && Number.isFinite(defaultMs)) {
      if (toMs - defaultMs >= requiredReserveMs) {
        return DEFAULT_CUSTOM_START_DATE;
      }
      const fallbackMs = toMs - requiredReserveMs;
      return new Date(toWeekdayMs(fallbackMs, Number.NEGATIVE_INFINITY, toMs))
        .toISOString()
        .slice(0, 10);
    }
    return DEFAULT_CUSTOM_START_DATE <= to ? DEFAULT_CUSTOM_START_DATE : to;
  }
  return DEFAULT_CUSTOM_START_DATE;
}

@Injectable()
export class LaunchStore {
  private readonly api = inject(LAUNCH_API);
  private readonly workshopApi = inject(WORKSHOP_API, { optional: true });
  private readonly router = inject(Router);
  private readonly stubMode = inject(STUB_MODE);
  private readonly destroyRef = inject(DestroyRef);
  private customPapersLoadSeq = 0;
  private backgroundAlgorithmsLoadSeq = 0;
  private customStartDateTouched = false;
  private destroyed = false;

  readonly loading = signal(false);
  readonly loadingCustomPapers = signal(false);
  readonly loadingBackgroundAlgorithms = signal(false);
  readonly backgroundAlgorithmsError = signal(false);
  readonly submitting = signal(false);
  readonly error = signal<string | null>(null);
  readonly rejection = signal<LaunchRejectMessage | null>(null);
  readonly options = signal<LaunchOptions | null>(null);
  readonly customPapers = signal<readonly LaunchCustomPaper[]>([]);
  readonly backgroundAlgorithms = signal<readonly WorkshopAlgorithmSummary[]>([]);

  readonly traderKind = signal<TraderKind>('human');
  readonly durationDays = signal<SessionDurationDays>(60);
  readonly timeframe = signal<CandleTimeframe>('1d');
  readonly regime = signal<MarketRegime>('medium');
  readonly startMode = signal<StartMode>('random');
  readonly customStartDate = signal(DEFAULT_CUSTOM_START_DATE);
  readonly paperCount = signal(3);
  readonly selectedPaperIds = signal<readonly string[]>([]);
  readonly initialCapitalRub = signal<number | null>(1_000_000);
  readonly compareWithAlgorithm = signal<boolean>(true);
  readonly backgroundAlgorithmId = signal<string | null>(null);

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.customPapersLoadSeq++;
      this.backgroundAlgorithmsLoadSeq++;
    });
  }

  readonly capitalError = computed<string | null>(() => {
    const value = this.initialCapitalRub();
    if (value === null || !Number.isFinite(value)) {
      return 'Введите начальный капитал.';
    }
    if (value < MIN_INITIAL_CAPITAL_RUB || value > MAX_INITIAL_CAPITAL_RUB) {
      return 'Начальный капитал — от 10 000 до 100 000 000 ₽.';
    }
    if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) {
      return 'Начальный капитал — не более двух знаков после запятой.';
    }
    return null;
  });

  readonly isBlind = computed(() => this.startMode() === 'random');

  readonly maxPapersLimit = computed<number>(() => {
    const opts = this.options();
    if (!opts) {
      return MAX_SESSION_PAPERS;
    }
    return Math.min(MAX_SESSION_PAPERS, opts.maxPapers);
  });

  readonly paperCountOptions = computed<readonly number[]>(() => {
    const opts = this.options();
    if (!opts) {
      return [];
    }
    return buildPaperCountPresets(opts.minPapers, this.maxPapersLimit());
  });

  readonly selectedCustomPapers = computed(() => {
    const selected = new Set(this.selectedPaperIds());
    return this.customPapers().filter((p) => selected.has(p.id));
  });

  readonly selectedBackgroundAlgorithm = computed<WorkshopAlgorithmSummary | null>(() => {
    if (!this.compareWithAlgorithm()) {
      return null;
    }
    const id = this.backgroundAlgorithmId();
    if (id === null) {
      return null;
    }
    return this.backgroundAlgorithms().find((item) => item.id === id) ?? null;
  });

  /** Выбранная пара «шаг × длительность» всегда превышает лимит свечей. */
  readonly pairExceedsLimit = computed(() =>
    this.isPairDisabled(this.durationDays(), this.timeframe()),
  );

  readonly submitBlockHint = computed<string | null>(() => {
    const opts = this.options();
    if (!opts) {
      return null;
    }
    const capitalError = this.capitalError();
    if (capitalError) {
      return capitalError;
    }
    if (this.pairExceedsLimit()) {
      return `Выбранная пара шаг × длительность даёт больше ${opts.executionRules.maxBars.toLocaleString('ru-RU')} свечей — выберите другой шаг или длительность.`;
    }
    const maxPapers = this.maxPapersLimit();
    if (this.isBlind()) {
      if (this.paperCount() < opts.minPapers || this.paperCount() > maxPapers) {
        return `Количество бумаг — от ${opts.minPapers} до ${maxPapers} (максимум до ${MAX_SESSION_PAPERS} бумаг).`;
      }
      return null;
    }
    if (!this.customStartDate().trim()) {
      return 'Укажите дату начала периода.';
    }
    if (this.selectedPaperIds().length < opts.minPapers) {
      return opts.minPapers === 1
        ? 'Выберите хотя бы одну бумагу.'
        : `Выберите не менее ${opts.minPapers} бумаг.`;
    }
    if (this.selectedPaperIds().length > maxPapers) {
      return `Выбрано ${this.selectedPaperIds().length} бумаг — допускается до ${maxPapers} бумаг.`;
    }
    return null;
  });

  readonly submitError = computed<string | null>(
    () => this.rejection()?.title ?? this.submitBlockHint(),
  );

  readonly activePresetId = computed<LaunchPresetId | null>(() => {
    if (!this.isBlind()) {
      return null;
    }
    const match = LAUNCH_PRESETS.find(
      (preset) =>
        preset.durationDays === this.durationDays() &&
        preset.timeframe === this.timeframe() &&
        preset.regime === this.regime() &&
        preset.paperCount === this.paperCount() &&
        preset.initialCapitalRub === this.initialCapitalRub(),
    );
    return match?.id ?? null;
  });

  readonly canSubmit = computed(() => {
    const opts = this.options();
    if (!opts) {
      return false;
    }
    if (this.capitalError() !== null) {
      return false;
    }
    if (this.pairExceedsLimit()) {
      return false;
    }
    if (this.isBlind()) {
      return this.paperCount() >= opts.minPapers && this.paperCount() <= this.maxPapersLimit();
    }
    return this.submitBlockHint() === null;
  });

  /**
   * Пара «длительность × шаг» выключена, если длительность больше `maxDurationDaysByTimeframe` шага.
   * Лимит 5 000 свечей в LaunchPlanner действует для всех ручных сессий (и случайной, и своей даты).
   */
  isPairDisabled(days: SessionDurationDays, timeframe: CandleTimeframe): boolean {
    const opts = this.options();
    if (!opts) {
      return false;
    }
    const maxDays = opts.maxDurationDaysByTimeframe[timeframe];
    return maxDays !== undefined && days > maxDays;
  }

  async init(): Promise<void> {
    if (this.destroyed) {
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    const algorithmsPromise = this.loadBackgroundAlgorithms();
    try {
      const opts = await this.api.getLaunchOptions();
      if (this.destroyed) {
        return;
      }
      this.options.set(opts);
      this.durationDays.set(opts.defaultDuration);
      this.timeframe.set(opts.defaultTimeframe);
      this.regime.set(opts.defaultRegime);
      this.initialCapitalRub.set(opts.defaultCapitalRub);
      this.paperCount.set(opts.defaultPaperCount);
      if (!this.customStartDateTouched) {
        this.customStartDate.set(
          pickSafeArchiveDate(opts.archiveFrom, opts.archiveTo, opts.defaultDuration),
        );
      }
    } catch (error) {
      if (!this.destroyed) {
        this.error.set(errorMessage(error, 'Не удалось загрузить параметры запуска.'));
      }
    } finally {
      if (!this.destroyed) {
        this.loading.set(false);
      }
    }
    await algorithmsPromise;
  }

  private async loadBackgroundAlgorithms(): Promise<void> {
    if (!this.workshopApi || this.destroyed) {
      return;
    }
    const seq = ++this.backgroundAlgorithmsLoadSeq;
    this.loadingBackgroundAlgorithms.set(true);
    this.backgroundAlgorithmsError.set(false);
    try {
      const page = await this.workshopApi.list({
        page: 1,
        pageSize: 100,
        sort: 'published_desc',
      });
      if (this.destroyed || seq !== this.backgroundAlgorithmsLoadSeq) {
        return;
      }
      const published = page.items.filter((item) => item.latestVersion > 0 && !item.isSystem);
      this.backgroundAlgorithms.set(published);
      const selectedId = this.backgroundAlgorithmId();
      if (selectedId !== null && !published.some((item) => item.id === selectedId)) {
        this.backgroundAlgorithmId.set(null);
      }
    } catch {
      if (!this.destroyed && seq === this.backgroundAlgorithmsLoadSeq) {
        this.backgroundAlgorithms.set([]);
        this.backgroundAlgorithmsError.set(true);
        this.backgroundAlgorithmId.set(null);
      }
    } finally {
      if (!this.destroyed && seq === this.backgroundAlgorithmsLoadSeq) {
        this.loadingBackgroundAlgorithms.set(false);
      }
    }
  }

  async retry(): Promise<void> {
    if (!this.options()) {
      await this.init();
      return;
    }
    if (!this.isBlind() && this.customPapers().length === 0) {
      await this.setStartMode('custom');
    }
  }

  applyPreset(
    preset: Pick<
      LaunchPreset,
      'durationDays' | 'timeframe' | 'regime' | 'paperCount' | 'initialCapitalRub'
    >,
  ): void {
    this.customPapersLoadSeq++;
    this.loadingCustomPapers.set(false);
    this.startMode.set('random');
    this.selectedPaperIds.set([]);
    this.customPapers.set([]);
    this.durationDays.set(preset.durationDays);
    this.timeframe.set(preset.timeframe);
    this.regime.set(preset.regime);
    this.paperCount.set(preset.paperCount);
    this.initialCapitalRub.set(preset.initialCapitalRub);
    this.rejection.set(null);
  }

  setDuration(days: SessionDurationDays): void {
    this.durationDays.set(days);
    this.rejection.set(null);
  }

  setTimeframe(tf: CandleTimeframe): void {
    this.timeframe.set(tf);
    this.rejection.set(null);
  }

  setRegime(regime: MarketRegime): void {
    this.regime.set(regime);
    this.rejection.set(null);
  }

  async setStartMode(mode: StartMode): Promise<void> {
    this.startMode.set(mode);
    this.rejection.set(null);

    if (mode === 'random') {
      this.customPapersLoadSeq++;
      this.loadingCustomPapers.set(false);
      this.selectedPaperIds.set([]);
      this.customPapers.set([]);
      return;
    }

    const seq = ++this.customPapersLoadSeq;
    this.loadingCustomPapers.set(true);
    try {
      const papers = await this.api.getAvailablePapers();
      if (seq !== this.customPapersLoadSeq || this.startMode() !== 'custom') {
        return;
      }
      this.customPapers.set(papers);
      const minCount = this.options()?.minPapers ?? 1;
      const defaultSelection = Math.max(minCount, Math.min(this.paperCount(), papers.length));
      this.selectedPaperIds.set(papers.slice(0, defaultSelection).map((p) => p.id));
    } catch (error) {
      if (seq === this.customPapersLoadSeq) {
        this.error.set(errorMessage(error, 'Не удалось загрузить список бумаг.'));
      }
    } finally {
      if (seq === this.customPapersLoadSeq) {
        this.loadingCustomPapers.set(false);
      }
    }
  }

  setCustomStartDate(date: string): void {
    this.customStartDateTouched = true;
    this.customStartDate.set(date);
    this.rejection.set(null);
  }

  setPaperCount(count: number): void {
    this.paperCount.set(count);
    this.rejection.set(null);
  }

  setInitialCapital(amountRub: number | null): void {
    this.initialCapitalRub.set(amountRub);
    this.rejection.set(null);
  }

  setCompareWithAlgorithm(enabled: boolean): void {
    this.compareWithAlgorithm.set(enabled);
    this.rejection.set(null);
  }

  setBackgroundAlgorithm(algorithmId: string | null): void {
    this.backgroundAlgorithmId.set(algorithmId);
    if (algorithmId !== null) {
      this.compareWithAlgorithm.set(true);
    }
    this.rejection.set(null);
  }

  setSelectedPaperIds(paperIds: readonly string[]): void {
    this.selectedPaperIds.set(Array.from(new Set(paperIds)));
    this.rejection.set(null);
  }

  togglePaper(paperId: string): void {
    const current = this.selectedPaperIds();

    if (current.includes(paperId)) {
      this.selectedPaperIds.set(current.filter((id) => id !== paperId));
    } else {
      this.selectedPaperIds.set([...current, paperId]);
    }
    this.rejection.set(null);
  }

  async launch(): Promise<boolean> {
    const initialCapitalRub = this.initialCapitalRub();
    if (this.submitting() || !this.canSubmit() || initialCapitalRub === null) {
      return false;
    }

    this.submitting.set(true);
    this.error.set(null);
    this.rejection.set(null);

    try {
      const blind = this.isBlind();
      const result = await this.api.startSession({
        traderKind: this.traderKind(),
        durationDays: this.durationDays(),
        timeframe: this.timeframe(),
        regime: this.regime(),
        startMode: this.startMode(),
        customStartDate: blind ? null : this.customStartDate(),
        paperCount: blind ? this.paperCount() : null,
        paperIds: blind ? null : this.selectedPaperIds(),
        initialCapital: initialCapitalRub.toFixed(2),
        compareWithAlgorithm: this.compareWithAlgorithm(),
        backgroundAlgorithmId: this.compareWithAlgorithm() ? this.backgroundAlgorithmId() : null,
      });

      if (!result.accepted) {
        this.rejection.set(
          formatLaunchRejection(result.reason, {
            field: result.field,
            barsCount: result.barsCount,
            maxBars: result.maxBars,
          }),
        );
        return false;
      }

      // Пока арена не подключена к API, в настоящем режиме идём в историю, а не на заглушку арены.
      const target = isFeatureOpen('arena', this.stubMode)
        ? ['/arena', result.sessionId]
        : ['/history'];
      await this.router.navigate(target);
      return true;
    } catch (error) {
      this.error.set(errorMessage(error, 'Не удалось запустить сессию. Попробуйте ещё раз.'));
      return false;
    } finally {
      this.submitting.set(false);
    }
  }
}
