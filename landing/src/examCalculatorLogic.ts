export type StudyUnit = 'pages' | 'chapters';
export type WorkloadLevel = 'review_only' | 'sustainable' | 'intensive' | 'overloaded';
export type ValidationErrorCode =
  | 'date_invalid'
  | 'date_past'
  | 'date_too_far'
  | 'total_invalid'
  | 'completed_invalid'
  | 'days_per_week_invalid'
  | 'buffer_invalid';

export interface ExamPlanRawInput {
  examName: string;
  unit: StudyUnit;
  totalUnitsRaw: string;
  completedUnitsRaw: string;
  todayIso: string;
  examDateIso: string;
  daysPerWeekRaw: string;
  bufferDaysRaw: string;
}

export interface ExamPhaseSummary {
  id: 'reading' | 'active_recall' | 'buffer';
  studyDays: number;
  units: number;
  sharePercent: number;
}

export interface ExamWeekRow {
  weekNumber: number;
  startUtcMs: number;
  endUtcMs: number;
  calendarDays: number;
  studyDays: number;
  activeStudyDays: number;
  bufferStudyDays: number;
  newUnits: number;
  cumulativeUnitsAfter: number;
  phase: 'reading' | 'active_recall' | 'buffer' | 'mixed';
}

export interface ExamPlanResult {
  examName: string;
  unit: StudyUnit;
  todayUtcMs: number;
  examDateUtcMs: number;
  examDateIso: string;
  totalUnits: number;
  completedUnits: number;
  remainingUnits: number;
  reviewOnly: boolean;
  calendarDaysRemaining: number;
  daysPerWeek: number;
  studyDaysCount: number;
  requestedBufferDays: number;
  effectiveBufferDays: number;
  bufferAdjusted: boolean;
  activeStudyDays: number;
  unitsPerActiveDayExact: number;
  unitsPerActiveDayCeil: number;
  estimatedActiveMinutesPerDay: number;
  estimatedFsrsCardsPerActiveDay: number;
  workloadLevel: WorkloadLevel;
  phases: [ExamPhaseSummary, ExamPhaseSummary, ExamPhaseSummary];
  weeks: ExamWeekRow[];
}

export type ExamPlanComputation =
  | { ok: true; plan: ExamPlanResult }
  | { ok: false; errors: ValidationErrorCode[] };

export interface MarkdownLabels {
  locale: 'it' | 'en';
  defaultTitle: string;
  examDateLabel: string;
  remainingLabel: string;
  dailyPaceLabel: string;
  studyDaysLabel: string;
  bufferLabel: string;
  workloadLabel: string;
  workloadNames: Record<WorkloadLevel, string>;
  unitPlural: Record<StudyUnit, string>;
  unitPerDay: Record<StudyUnit, string>;
  reviewOnlyPace: string;
  phasesHeading: string;
  phaseNames: Record<'reading' | 'active_recall' | 'buffer', string>;
  phaseLineTemplate: string;
  scheduleHeading: string;
  weekPrefix: string;
  daysUnit: string;
  reviewTag: string;
  studyTag: string;
  mixedTag: string;
  heuristicFootnote: string;
  generatedByFooter: string;
}

const MS_PER_DAY = 86_400_000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const INTEGER_RE = /^\d+$/;

const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function parseIsoDateUtc(value: string): number | null {
  const trimmed = value.trim();
  const match = ISO_DATE_RE.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return utcMs;
}

export function formatUtcIsoDate(utcMs: number): string {
  const d = new Date(utcMs);
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatLocalIsoDate(date: Date): string {
  const y = String(date.getFullYear()).padStart(4, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDaysToIsoDate(baseIso: string, deltaDays: number): string {
  const baseUtc = parseIsoDateUtc(baseIso);
  if (baseUtc === null) return baseIso;
  return formatUtcIsoDate(baseUtc + deltaDays * MS_PER_DAY);
}

export function formatShortDate(utcMs: number, locale: 'it' | 'en'): string {
  const d = new Date(utcMs);
  const day = d.getUTCDate();
  const monthIdx = d.getUTCMonth();
  if (locale === 'it') {
    return `${String(day).padStart(2, '0')}/${String(monthIdx + 1).padStart(2, '0')}`;
  }
  return `${EN_MONTHS[monthIdx] ?? ''} ${day}`;
}

export function formatFullDate(utcMs: number, locale: 'it' | 'en'): string {
  const d = new Date(utcMs);
  const day = d.getUTCDate();
  const monthIdx = d.getUTCMonth();
  const year = d.getUTCFullYear();
  if (locale === 'it') {
    return `${String(day).padStart(2, '0')}/${String(monthIdx + 1).padStart(2, '0')}/${year}`;
  }
  return `${EN_MONTHS[monthIdx] ?? ''} ${day}, ${year}`;
}

/**
 * Ripartizione intera a somma esatta con metodo dei resti maggiori (Hamilton).
 * Garantisce sum(result) === total per ogni total >= 0 intero e weights non negativi con somma > 0.
 */
export function allocateProportionally(total: number, weights: readonly number[]): number[] {
  if (weights.length === 0) return [];
  const weightSum = weights.reduce((acc, w) => acc + Math.max(0, w), 0);
  if (total <= 0 || weightSum <= 0) {
    return weights.map(() => 0);
  }
  const exact = weights.map((w) => (Math.max(0, w) / weightSum) * total);
  const floors = exact.map((v) => Math.floor(v));
  let remainder = total - floors.reduce((acc, v) => acc + v, 0);
  const ranked = exact
    .map((v, idx) => ({ idx, frac: v - (floors[idx] ?? 0), weight: Math.max(0, weights[idx] ?? 0) }))
    .sort((a, b) => {
      if (b.frac !== a.frac) return b.frac - a.frac;
      if (b.weight !== a.weight) return b.weight - a.weight;
      return a.idx - b.idx;
    });
  for (let i = 0; i < remainder; i += 1) {
    const slot = ranked[i];
    if (slot) {
      floors[slot.idx] = (floors[slot.idx] ?? 0) + 1;
    }
  }
  return floors;
}

function parseStrictNonNegativeInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!INTEGER_RE.test(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num)) return null;
  return num;
}

export function computeExamPlan(input: ExamPlanRawInput): ExamPlanComputation {
  const errors: ValidationErrorCode[] = [];

  const todayUtcMs = parseIsoDateUtc(input.todayIso);
  const examDateUtcMs = parseIsoDateUtc(input.examDateIso);
  let calendarDaysRemaining = 0;

  if (todayUtcMs === null || examDateUtcMs === null) {
    errors.push('date_invalid');
  } else {
    calendarDaysRemaining = Math.round((examDateUtcMs - todayUtcMs) / MS_PER_DAY);
    if (calendarDaysRemaining < 1) {
      errors.push('date_past');
    } else if (calendarDaysRemaining > 365) {
      errors.push('date_too_far');
    }
  }

  const totalUnits = parseStrictNonNegativeInt(input.totalUnitsRaw);
  if (totalUnits === null || totalUnits < 1 || totalUnits > 5000) {
    errors.push('total_invalid');
  }

  const completedTrimmed = input.completedUnitsRaw.trim();
  const completedUnits =
    completedTrimmed === '' ? 0 : parseStrictNonNegativeInt(completedTrimmed);
  if (completedUnits === null || completedUnits < 0 || completedUnits > 5000) {
    errors.push('completed_invalid');
  }

  const daysPerWeek = parseStrictNonNegativeInt(input.daysPerWeekRaw);
  if (daysPerWeek === null || daysPerWeek < 1 || daysPerWeek > 7) {
    errors.push('days_per_week_invalid');
  }

  const requestedBufferDays = parseStrictNonNegativeInt(input.bufferDaysRaw);
  if (requestedBufferDays === null || requestedBufferDays < 0 || requestedBufferDays > 14) {
    errors.push('buffer_invalid');
  }

  if (
    errors.length > 0 ||
    todayUtcMs === null ||
    examDateUtcMs === null ||
    totalUnits === null ||
    completedUnits === null ||
    daysPerWeek === null ||
    requestedBufferDays === null
  ) {
    return { ok: false, errors };
  }

  const clampedCompleted = Math.min(completedUnits, totalUnits);
  const remainingUnits = Math.max(0, totalUnits - clampedCompleted);
  const reviewOnly = remainingUnits === 0;

  // Blocchi mobili di 7 giorni a partire da oggi (esclude il giorno dell'esame)
  const rawWeeks: Array<{
    weekNumber: number;
    startUtcMs: number;
    endUtcMs: number;
    calendarDays: number;
    studyDays: number;
  }> = [];

  let offset = 0;
  let weekNumber = 1;
  while (offset < calendarDaysRemaining) {
    const calendarDays = Math.min(7, calendarDaysRemaining - offset);
    const studyDays = Math.min(calendarDays, daysPerWeek);
    rawWeeks.push({
      weekNumber,
      startUtcMs: todayUtcMs + offset * MS_PER_DAY,
      endUtcMs: todayUtcMs + (offset + calendarDays - 1) * MS_PER_DAY,
      calendarDays,
      studyDays,
    });
    offset += calendarDays;
    weekNumber += 1;
  }

  const studyDaysCount = rawWeeks.reduce((acc, w) => acc + w.studyDays, 0);

  let effectiveBufferDays: number;
  let bufferAdjusted = false;
  if (reviewOnly) {
    effectiveBufferDays = studyDaysCount;
  } else {
    effectiveBufferDays = Math.min(requestedBufferDays, Math.max(0, studyDaysCount - 1));
    bufferAdjusted = effectiveBufferDays < requestedBufferDays;
  }

  const activeStudyDays = studyDaysCount - effectiveBufferDays;

  // Ripartizione nelle 3 fasi con somma esatta dei giorni e delle unità
  let phase1Days = 0;
  let phase2Days = 0;
  const phase3Days = effectiveBufferDays;

  if (!reviewOnly) {
    if (activeStudyDays === 1) {
      phase1Days = 1;
      phase2Days = 0;
    } else {
      phase1Days = Math.min(activeStudyDays - 1, Math.max(1, Math.round(activeStudyDays * 0.6)));
      phase2Days = activeStudyDays - phase1Days;
    }
  }

  const phaseUnits = allocateProportionally(remainingUnits, [phase1Days, phase2Days]);
  const phase1Units = phaseUnits[0] ?? 0;
  const phase2Units = phaseUnits[1] ?? 0;

  const phaseShares = allocateProportionally(100, [phase1Days, phase2Days, phase3Days]);
  const phases: [ExamPhaseSummary, ExamPhaseSummary, ExamPhaseSummary] = [
    {
      id: 'reading',
      studyDays: phase1Days,
      units: phase1Units,
      sharePercent: phaseShares[0] ?? 0,
    },
    {
      id: 'active_recall',
      studyDays: phase2Days,
      units: phase2Units,
      sharePercent: phaseShares[1] ?? 0,
    },
    {
      id: 'buffer',
      studyDays: phase3Days,
      units: 0,
      sharePercent: phaseShares[2] ?? 0,
    },
  ];

  // Assegna i giorni di buffer a ritroso dalle ultime settimane
  const bufferByWeek = rawWeeks.map(() => 0);
  let remainingBufferToPlace = effectiveBufferDays;
  for (let i = rawWeeks.length - 1; i >= 0 && remainingBufferToPlace > 0; i -= 1) {
    const w = rawWeeks[i];
    if (!w) continue;
    const assigned = Math.min(w.studyDays, remainingBufferToPlace);
    bufferByWeek[i] = assigned;
    remainingBufferToPlace -= assigned;
  }

  const activeByWeek = rawWeeks.map((w, idx) => w.studyDays - (bufferByWeek[idx] ?? 0));
  const unitsByWeek = allocateProportionally(remainingUnits, activeByWeek);

  let cumulativeActiveDays = 0;
  let cumulativeUnits = clampedCompleted;
  const weeks: ExamWeekRow[] = rawWeeks.map((w, idx) => {
    const bufferStudyDays = bufferByWeek[idx] ?? 0;
    const weekActiveDays = activeByWeek[idx] ?? 0;
    const newUnits = unitsByWeek[idx] ?? 0;
    const prevActiveEnd = cumulativeActiveDays;
    cumulativeActiveDays += weekActiveDays;
    cumulativeUnits += newUnits;

    let phase: ExamWeekRow['phase'];
    if (weekActiveDays === 0) {
      phase = 'buffer';
    } else if (bufferStudyDays > 0) {
      phase = 'mixed';
    } else if (cumulativeActiveDays <= phase1Days) {
      phase = 'reading';
    } else if (prevActiveEnd >= phase1Days) {
      phase = 'active_recall';
    } else {
      phase = 'mixed';
    }

    return {
      weekNumber: w.weekNumber,
      startUtcMs: w.startUtcMs,
      endUtcMs: w.endUtcMs,
      calendarDays: w.calendarDays,
      studyDays: w.studyDays,
      activeStudyDays: weekActiveDays,
      bufferStudyDays,
      newUnits,
      cumulativeUnitsAfter: cumulativeUnits,
      phase,
    };
  });

  const unitsPerActiveDayExact = activeStudyDays > 0 ? remainingUnits / activeStudyDays : 0;
  const unitsPerActiveDayCeil = activeStudyDays > 0 ? Math.ceil(unitsPerActiveDayExact) : 0;

  let workloadLevel: WorkloadLevel;
  if (reviewOnly) {
    workloadLevel = 'review_only';
  } else if (input.unit === 'pages') {
    if (unitsPerActiveDayExact <= 20) workloadLevel = 'sustainable';
    else if (unitsPerActiveDayExact <= 40) workloadLevel = 'intensive';
    else workloadLevel = 'overloaded';
  } else {
    if (unitsPerActiveDayExact <= 1.5) workloadLevel = 'sustainable';
    else if (unitsPerActiveDayExact <= 3) workloadLevel = 'intensive';
    else workloadLevel = 'overloaded';
  }

  // Stime euristiche indicative (non proiezione FSRS matematica reale)
  const estimatedActiveMinutesPerDay = reviewOnly
    ? 45
    : input.unit === 'pages'
      ? Math.max(15, Math.round(unitsPerActiveDayExact * 4))
      : Math.max(20, Math.round(unitsPerActiveDayExact * 45));

  const estimatedFsrsCardsPerActiveDay = reviewOnly
    ? Math.max(15, Math.min(60, Math.round(totalUnits / (input.unit === 'pages' ? 10 : 1))))
    : input.unit === 'pages'
      ? Math.max(5, Math.round(unitsPerActiveDayExact / 3))
      : Math.max(5, Math.round(unitsPerActiveDayExact * 10));

  return {
    ok: true,
    plan: {
      examName: sanitizeMarkdownText(input.examName, 120),
      unit: input.unit,
      todayUtcMs,
      examDateUtcMs,
      examDateIso: formatUtcIsoDate(examDateUtcMs),
      totalUnits,
      completedUnits: clampedCompleted,
      remainingUnits,
      reviewOnly,
      calendarDaysRemaining,
      daysPerWeek,
      studyDaysCount,
      requestedBufferDays,
      effectiveBufferDays,
      bufferAdjusted,
      activeStudyDays,
      unitsPerActiveDayExact,
      unitsPerActiveDayCeil,
      estimatedActiveMinutesPerDay,
      estimatedFsrsCardsPerActiveDay,
      workloadLevel,
      phases,
      weeks,
    },
  };
}

export function sanitizeMarkdownText(raw: string, maxLength = 120): string {
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[#|<>`]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLength);
}

export function formatDecimalPace(value: number, locale: 'it' | 'en'): string {
  const rounded = Math.round(value * 10) / 10;
  const formatted = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return locale === 'it' ? formatted.replace('.', ',') : formatted;
}

export function buildPlanMarkdown(plan: ExamPlanResult, labels: MarkdownLabels): string {
  const title = plan.examName || labels.defaultTitle;
  const unitName = labels.unitPlural[plan.unit];
  const paceStr = plan.reviewOnly
    ? labels.reviewOnlyPace
    : `${plan.unitsPerActiveDayCeil} ${labels.unitPerDay[plan.unit]} (${formatDecimalPace(plan.unitsPerActiveDayExact, labels.locale)})`;

  const lines: string[] = [
    `# ${title}`,
    '',
    `- **${labels.examDateLabel}:** ${formatFullDate(plan.examDateUtcMs, labels.locale)} (-${plan.calendarDaysRemaining} ${labels.daysUnit})`,
    `- **${labels.remainingLabel}:** ${plan.remainingUnits} / ${plan.totalUnits} ${unitName}`,
    `- **${labels.dailyPaceLabel}:** ${paceStr}`,
    `- **${labels.studyDaysLabel}:** ${plan.studyDaysCount} (${plan.daysPerWeek}/7)`,
    `- **${labels.bufferLabel}:** ${plan.effectiveBufferDays} ${labels.daysUnit}`,
    `- **${labels.workloadLabel}:** ${labels.workloadNames[plan.workloadLevel]}`,
    '',
    `## ${labels.phasesHeading}`,
    '',
  ];

  for (const phase of plan.phases) {
    if (phase.studyDays === 0) continue;
    const phaseText = labels.phaseLineTemplate
      .replace('{name}', labels.phaseNames[phase.id])
      .replace('{days}', String(phase.studyDays))
      .replace('{share}', String(phase.sharePercent))
      .replace('{units}', String(phase.units))
      .replace('{unitName}', unitName);
    lines.push(`- ${phaseText}`);
  }

  lines.push('', `## ${labels.scheduleHeading}`, '');

  for (const w of plan.weeks) {
    const range = `${formatShortDate(w.startUtcMs, labels.locale)}–${formatShortDate(w.endUtcMs, labels.locale)}`;
    const tag =
      w.phase === 'buffer'
        ? labels.reviewTag
        : w.phase === 'mixed'
          ? labels.mixedTag
          : labels.studyTag;
    const unitPart =
      w.newUnits > 0 ? `${w.newUnits} ${unitName} (${w.cumulativeUnitsAfter}/${plan.totalUnits})` : labels.reviewOnlyPace;
    lines.push(
      `- [ ] **${labels.weekPrefix} ${w.weekNumber}** (${range}) — ${w.studyDays} ${labels.daysUnit} · ${unitPart} · _${tag}_`
    );
  }

  lines.push('', `> ${labels.heuristicFootnote}`, '', `_${labels.generatedByFooter}_`, '');
  return lines.join('\n');
}
