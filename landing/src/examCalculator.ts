import {
  addDaysToIsoDate,
  buildPlanMarkdown,
  computeExamPlan,
  formatDecimalPace,
  formatFullDate,
  formatLocalIsoDate,
  formatShortDate,
  type ExamPlanResult,
  type MarkdownLabels,
  type StudyUnit,
  type ValidationErrorCode,
  type WorkloadLevel,
} from './examCalculatorLogic.ts';

interface RuntimeI18n {
  locale: 'it' | 'en';
  defaultTitle: string;
  downloadFilename: string;
  daysUnit: string;
  perWeekSuffix: string;
  examInTemplate: string;
  bufferAdjustedNotice: string;
  reviewOnlyBanner: string;
  copiedOk: string;
  copiedErr: string;
  downloadedOk: string;
  reviewOnlyPace: string;
  activeDaysMetaTemplate: string;
  effortTemplate: string;
  effortReviewTemplate: string;
  unitPlural: Record<StudyUnit, string>;
  unitPerDay: Record<StudyUnit, string>;
  totalLabel: Record<StudyUnit, string>;
  completedLabel: Record<StudyUnit, string>;
  workloadBadges: Record<WorkloadLevel, string>;
  workloadNames: Record<WorkloadLevel, string>;
  phaseNames: Record<'reading' | 'active_recall' | 'buffer', string>;
  phaseDesc: Record<'reading' | 'active_recall' | 'buffer', string>;
  phaseSummaryTemplate: string;
  phaseBufferTemplate: string;
  phaseLineTemplate: string;
  weekPrefix: string;
  weekPrefixLong: string;
  studyTag: string;
  reviewTag: string;
  mixedTag: string;
  cumulativeTemplate: string;
  errors: Record<ValidationErrorCode, string>;
  md: {
    examDateLabel: string;
    remainingLabel: string;
    dailyPaceLabel: string;
    studyDaysLabel: string;
    bufferLabel: string;
    workloadLabel: string;
    phasesHeading: string;
    scheduleHeading: string;
    heuristicFootnote: string;
    generatedByFooter: string;
  };
}

function readRuntimeI18n(): RuntimeI18n | null {
  const el = document.getElementById('exam-calc-i18n');
  if (!el?.textContent) return null;
  try {
    return JSON.parse(el.textContent) as RuntimeI18n;
  } catch {
    return null;
  }
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy
    }
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  textarea.style.top = '0';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}

function toMarkdownLabels(i18n: RuntimeI18n): MarkdownLabels {
  return {
    locale: i18n.locale,
    defaultTitle: i18n.defaultTitle,
    examDateLabel: i18n.md.examDateLabel,
    remainingLabel: i18n.md.remainingLabel,
    dailyPaceLabel: i18n.md.dailyPaceLabel,
    studyDaysLabel: i18n.md.studyDaysLabel,
    bufferLabel: i18n.md.bufferLabel,
    workloadLabel: i18n.md.workloadLabel,
    workloadNames: i18n.workloadNames,
    unitPlural: i18n.unitPlural,
    unitPerDay: i18n.unitPerDay,
    reviewOnlyPace: i18n.reviewOnlyPace,
    phasesHeading: i18n.md.phasesHeading,
    phaseNames: i18n.phaseNames,
    phaseLineTemplate: i18n.phaseLineTemplate,
    scheduleHeading: i18n.md.scheduleHeading,
    weekPrefix: i18n.weekPrefixLong,
    daysUnit: i18n.daysUnit,
    reviewTag: i18n.reviewTag,
    studyTag: i18n.studyTag,
    mixedTag: i18n.mixedTag,
    heuristicFootnote: i18n.md.heuristicFootnote,
    generatedByFooter: i18n.md.generatedByFooter,
  };
}

function initExamCalculator(): void {
  const root = document.getElementById('exam-calculator-app');
  const i18n = readRuntimeI18n();
  if (!root || !i18n) return;

  const examNameInput = document.getElementById('calc-exam-name') as HTMLInputElement | null;
  const totalInput = document.getElementById('calc-total-units') as HTMLInputElement | null;
  const completedInput = document.getElementById('calc-completed-units') as HTMLInputElement | null;
  const totalLabelEl = document.getElementById('calc-total-label');
  const completedLabelEl = document.getElementById('calc-completed-label');
  const dateInput = document.getElementById('calc-exam-date') as HTMLInputElement | null;
  const daysPerWeekSelect = document.getElementById('calc-days-per-week') as HTMLSelectElement | null;
  const bufferDaysSelect = document.getElementById('calc-buffer-days') as HTMLSelectElement | null;
  const resetBtn = document.getElementById('calc-reset-btn') as HTMLButtonElement | null;
  const unitButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-calc-unit]')
  );
  const presetButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-calc-preset]')
  );

  const errorBox = document.getElementById('calc-error-box');
  const errorList = document.getElementById('calc-error-list');
  const resultsWrap = document.getElementById('calc-results-wrap');
  const noticeBox = document.getElementById('calc-notice-box');

  const planHeading = document.getElementById('calc-plan-heading');
  const planSubtitle = document.getElementById('calc-plan-subtitle');
  const workloadBadge = document.getElementById('calc-workload-badge');

  const kpiPaceValue = document.getElementById('calc-kpi-pace-value');
  const kpiPaceMeta = document.getElementById('calc-kpi-pace-meta');
  const kpiStudyDaysValue = document.getElementById('calc-kpi-days-value');
  const kpiStudyDaysMeta = document.getElementById('calc-kpi-days-meta');
  const kpiRemainingValue = document.getElementById('calc-kpi-remaining-value');
  const kpiRemainingMeta = document.getElementById('calc-kpi-remaining-meta');
  const kpiEffortValue = document.getElementById('calc-kpi-effort-value');
  const kpiEffortMeta = document.getElementById('calc-kpi-effort-meta');

  const phasesContainer = document.getElementById('calc-phases-list');
  const weeksTbody = document.getElementById('calc-weeks-tbody');

  const copyMdBtn = document.getElementById('calc-copy-md') as HTMLButtonElement | null;
  const downloadMdBtn = document.getElementById('calc-download-md') as HTMLButtonElement | null;
  const printPdfBtn = document.getElementById('calc-print-pdf') as HTMLButtonElement | null;
  const actionStatus = document.getElementById('calc-action-status');

  if (!totalInput || !completedInput || !dateInput || !daysPerWeekSelect || !bufferDaysSelect) {
    return;
  }

  const todayIso = formatLocalIsoDate(new Date());
  const minDateIso = addDaysToIsoDate(todayIso, 1);
  const maxDateIso = addDaysToIsoDate(todayIso, 365);
  dateInput.min = minDateIso;
  dateInput.max = maxDateIso;

  let currentUnit: StudyUnit = 'pages';
  let lastValidPlan: ExamPlanResult | null = null;
  let statusTimer: number | null = null;

  const activeUnitClasses = [
    'bg-[#1F3A5F]',
    'text-white',
    'border-[#1F3A5F]',
    'dark:bg-[#8FB3E0]',
    'dark:text-[#121417]',
    'dark:border-[#8FB3E0]',
  ];
  const inactiveUnitClasses = [
    'bg-surface',
    'text-text',
    'border-border-strong',
    'hover:bg-surface-muted',
  ];

  const setStatusMessage = (msg: string) => {
    if (!actionStatus) return;
    actionStatus.textContent = msg;
    actionStatus.hidden = false;
    if (statusTimer !== null) window.clearTimeout(statusTimer);
    statusTimer = window.setTimeout(() => {
      actionStatus.hidden = true;
    }, 3600);
  };

  const applyUnitUi = (unit: StudyUnit, adjustDefaultTotal: boolean) => {
    const prevUnit = currentUnit;
    currentUnit = unit;
    for (const btn of unitButtons) {
      const isSelected = btn.dataset.calcUnit === unit;
      btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      if (isSelected) {
        btn.classList.remove(...inactiveUnitClasses);
        btn.classList.add(...activeUnitClasses);
      } else {
        btn.classList.remove(...activeUnitClasses);
        btn.classList.add(...inactiveUnitClasses);
      }
    }
    if (totalLabelEl) totalLabelEl.textContent = i18n.totalLabel[unit];
    if (completedLabelEl) completedLabelEl.textContent = i18n.completedLabel[unit];

    if (adjustDefaultTotal && prevUnit !== unit) {
      if (unit === 'chapters' && totalInput.value === '220') {
        totalInput.value = '14';
      } else if (unit === 'pages' && totalInput.value === '14') {
        totalInput.value = '220';
      }
    }
  };

  const applyDefaults = () => {
    if (examNameInput) examNameInput.value = '';
    applyUnitUi('pages', false);
    totalInput.value = '220';
    completedInput.value = '0';
    dateInput.value = addDaysToIsoDate(todayIso, 21);
    daysPerWeekSelect.value = '5';
    bufferDaysSelect.value = '4';
  };

  const setExportEnabled = (enabled: boolean) => {
    if (copyMdBtn) copyMdBtn.disabled = !enabled;
    if (downloadMdBtn) downloadMdBtn.disabled = !enabled;
    if (printPdfBtn) printPdfBtn.disabled = !enabled;
  };

  const renderWorkloadBadge = (level: WorkloadLevel) => {
    if (!workloadBadge) return;
    workloadBadge.textContent = i18n.workloadBadges[level];
    workloadBadge.className =
      'self-start px-3 py-1 rounded-full text-xs font-semibold border transition-colors';
    if (level === 'sustainable' || level === 'review_only') {
      workloadBadge.classList.add('bg-surface', 'border-border-strong', 'text-success');
    } else if (level === 'intensive') {
      workloadBadge.classList.add('bg-amber-tint', 'border-border', 'text-amber-text');
    } else {
      workloadBadge.classList.add('bg-surface', 'border-danger', 'text-danger');
    }
  };

  const renderPlan = (plan: ExamPlanResult) => {
    lastValidPlan = plan;
    setExportEnabled(true);
    if (errorBox) errorBox.hidden = true;
    if (resultsWrap) resultsWrap.hidden = false;

    if (planHeading) {
      planHeading.textContent = plan.examName || i18n.defaultTitle;
    }
    if (planSubtitle) {
      planSubtitle.textContent = i18n.examInTemplate
        .replace('{days}', String(plan.calendarDaysRemaining))
        .replace('{date}', formatFullDate(plan.examDateUtcMs, i18n.locale));
    }

    renderWorkloadBadge(plan.workloadLevel);

    if (noticeBox) {
      if (plan.reviewOnly) {
        noticeBox.textContent = i18n.reviewOnlyBanner.replace(
          '{days}',
          String(plan.studyDaysCount)
        );
        noticeBox.hidden = false;
      } else if (plan.bufferAdjusted) {
        noticeBox.textContent = i18n.bufferAdjustedNotice
          .replace('{effective}', String(plan.effectiveBufferDays))
          .replace('{requested}', String(plan.requestedBufferDays));
        noticeBox.hidden = false;
      } else {
        noticeBox.hidden = true;
        noticeBox.textContent = '';
      }
    }

    const unitName = i18n.unitPlural[plan.unit];
    if (kpiPaceValue) {
      kpiPaceValue.textContent = plan.reviewOnly
        ? i18n.reviewOnlyPace
        : `${plan.unitsPerActiveDayCeil} ${i18n.unitPerDay[plan.unit]}`;
    }
    if (kpiPaceMeta) {
      kpiPaceMeta.textContent = plan.reviewOnly
        ? `${plan.studyDaysCount} ${i18n.daysUnit}`
        : `${formatDecimalPace(plan.unitsPerActiveDayExact, i18n.locale)} ${i18n.unitPerDay[plan.unit]}`;
    }

    if (kpiStudyDaysValue) {
      kpiStudyDaysValue.textContent = `${plan.studyDaysCount} ${i18n.daysUnit}`;
    }
    if (kpiStudyDaysMeta) {
      kpiStudyDaysMeta.textContent = i18n.activeDaysMetaTemplate
        .replace('{active}', String(plan.activeStudyDays))
        .replace('{buffer}', String(plan.effectiveBufferDays));
    }

    if (kpiRemainingValue) {
      kpiRemainingValue.textContent = `${plan.remainingUnits} ${unitName}`;
    }
    if (kpiRemainingMeta) {
      kpiRemainingMeta.textContent = `${plan.completedUnits}/${plan.totalUnits} ${unitName}`;
    }

    if (kpiEffortValue) {
      const hours = Math.floor(plan.estimatedActiveMinutesPerDay / 60);
      const mins = plan.estimatedActiveMinutesPerDay % 60;
      kpiEffortValue.textContent =
        hours > 0 ? (mins > 0 ? `~${hours}h ${mins}m` : `~${hours}h`) : `~${mins} min`;
    }
    if (kpiEffortMeta) {
      const tpl = plan.reviewOnly ? i18n.effortReviewTemplate : i18n.effortTemplate;
      kpiEffortMeta.textContent = tpl
        .replace('{min}', String(plan.estimatedActiveMinutesPerDay))
        .replace('{cards}', String(plan.estimatedFsrsCardsPerActiveDay));
    }

    // 3 Fasi
    if (phasesContainer) {
      phasesContainer.replaceChildren();
      for (const phase of plan.phases) {
        const card = document.createElement('div');
        card.className = 'rounded-xl border border-border bg-paper p-4 flex flex-col gap-1.5';

        const topRow = document.createElement('div');
        topRow.className = 'flex flex-wrap items-center justify-between gap-2';

        const title = document.createElement('span');
        title.className = 'text-sm font-semibold text-text';
        title.textContent = i18n.phaseNames[phase.id];

        const badge = document.createElement('span');
        badge.className =
          phase.id === 'buffer'
            ? 'px-2.5 py-0.5 rounded-full bg-amber-tint text-amber-text text-xs font-semibold'
            : 'px-2.5 py-0.5 rounded-full bg-surface border border-border text-ink text-xs font-semibold';
        const summaryTpl =
          phase.id === 'buffer' ? i18n.phaseBufferTemplate : i18n.phaseSummaryTemplate;
        badge.textContent = summaryTpl
          .replace('{days}', String(phase.studyDays))
          .replace('{share}', String(phase.sharePercent))
          .replace('{units}', String(phase.units))
          .replace('{unitName}', unitName);

        topRow.append(title, badge);

        const barTrack = document.createElement('div');
        barTrack.className = 'w-full h-2 rounded-full bg-surface-muted overflow-hidden';
        const barFill = document.createElement('div');
        barFill.className =
          phase.id === 'buffer'
            ? 'h-full bg-[#F2B544] rounded-full'
            : 'h-full bg-[#1F3A5F] dark:bg-[#8FB3E0] rounded-full';
        barFill.style.width = `${phase.sharePercent}%`;
        barTrack.appendChild(barFill);

        const desc = document.createElement('p');
        desc.className = 'm-0 text-xs text-text-muted leading-relaxed';
        desc.textContent = i18n.phaseDesc[phase.id];

        card.append(topRow, barTrack, desc);
        phasesContainer.appendChild(card);
      }
    }

    // Tabella settimanale
    if (weeksTbody) {
      weeksTbody.replaceChildren();
      for (const week of plan.weeks) {
        const tr = document.createElement('tr');
        tr.className = 'border-b border-divider last:border-b-0';

        const tdWeek = document.createElement('td');
        tdWeek.className = 'p-2.5 sidebar:p-3 font-semibold text-text whitespace-nowrap';
        tdWeek.textContent = `${i18n.weekPrefix} ${week.weekNumber}`;

        const tdRange = document.createElement('td');
        tdRange.className = 'p-2.5 sidebar:p-3 text-text-muted whitespace-nowrap';
        tdRange.textContent = `${formatShortDate(week.startUtcMs, i18n.locale)}–${formatShortDate(week.endUtcMs, i18n.locale)}`;

        const tdDays = document.createElement('td');
        tdDays.className = 'p-2.5 sidebar:p-3 text-text-muted whitespace-nowrap';
        tdDays.textContent = `${week.studyDays} ${i18n.daysUnit}`;

        const tdTarget = document.createElement('td');
        tdTarget.className = 'p-2.5 sidebar:p-3 text-text font-medium';
        if (week.newUnits > 0) {
          const cum = i18n.cumulativeTemplate
            .replace('{done}', String(week.cumulativeUnitsAfter))
            .replace('{total}', String(plan.totalUnits));
          tdTarget.textContent = `${week.newUnits} ${unitName} (${cum})`;
        } else {
          tdTarget.textContent = i18n.reviewOnlyPace;
        }

        const tdPhase = document.createElement('td');
        tdPhase.className = 'p-2.5 sidebar:p-3';
        const pill = document.createElement('span');
        pill.className =
          week.phase === 'buffer'
            ? 'inline-block px-2 py-0.5 rounded-full bg-amber-tint text-amber-text text-[11px] font-semibold whitespace-nowrap'
            : 'inline-block px-2 py-0.5 rounded-full bg-surface-muted border border-border text-text text-[11px] font-semibold whitespace-nowrap';
        pill.textContent =
          week.phase === 'buffer'
            ? i18n.reviewTag
            : week.phase === 'mixed'
              ? i18n.mixedTag
              : i18n.studyTag;
        tdPhase.appendChild(pill);

        tr.append(tdWeek, tdRange, tdDays, tdTarget, tdPhase);
        weeksTbody.appendChild(tr);
      }
    }
  };

  const recalculate = () => {
    const res = computeExamPlan({
      examName: examNameInput?.value ?? '',
      unit: currentUnit,
      totalUnitsRaw: totalInput.value,
      completedUnitsRaw: completedInput.value,
      todayIso,
      examDateIso: dateInput.value,
      daysPerWeekRaw: daysPerWeekSelect.value,
      bufferDaysRaw: bufferDaysSelect.value,
    });

    if (!res.ok) {
      lastValidPlan = null;
      setExportEnabled(false);
      if (resultsWrap) resultsWrap.hidden = true;
      if (errorBox && errorList) {
        errorList.replaceChildren();
        for (const code of res.errors) {
          const li = document.createElement('li');
          li.textContent = i18n.errors[code];
          errorList.appendChild(li);
        }
        errorBox.hidden = false;
      }
      return;
    }

    renderPlan(res.plan);
  };

  // Event wiring
  for (const btn of unitButtons) {
    btn.addEventListener('click', () => {
      const target = btn.dataset.calcUnit === 'chapters' ? 'chapters' : 'pages';
      applyUnitUi(target, true);
      recalculate();
    });
  }

  for (const btn of presetButtons) {
    btn.addEventListener('click', () => {
      const unit: StudyUnit = btn.dataset.presetUnit === 'chapters' ? 'chapters' : 'pages';
      applyUnitUi(unit, false);
      if (examNameInput) examNameInput.value = btn.dataset.presetName ?? '';
      totalInput.value = btn.dataset.presetTotal ?? '220';
      completedInput.value = btn.dataset.presetCompleted ?? '0';
      const offsetDays = Number(btn.dataset.presetDays ?? '21');
      dateInput.value = addDaysToIsoDate(todayIso, Number.isFinite(offsetDays) ? offsetDays : 21);
      daysPerWeekSelect.value = btn.dataset.presetDpw ?? '5';
      bufferDaysSelect.value = btn.dataset.presetBuffer ?? '4';
      recalculate();
    });
  }

  [examNameInput, totalInput, completedInput, dateInput].forEach((input) => {
    input?.addEventListener('input', recalculate);
    input?.addEventListener('change', recalculate);
  });
  daysPerWeekSelect.addEventListener('change', recalculate);
  bufferDaysSelect.addEventListener('change', recalculate);

  resetBtn?.addEventListener('click', () => {
    applyDefaults();
    recalculate();
  });

  copyMdBtn?.addEventListener('click', async () => {
    if (!lastValidPlan) return;
    const md = buildPlanMarkdown(lastValidPlan, toMarkdownLabels(i18n));
    const ok = await copyTextSafe(md);
    setStatusMessage(ok ? i18n.copiedOk : i18n.copiedErr);
  });

  downloadMdBtn?.addEventListener('click', () => {
    if (!lastValidPlan) return;
    const md = buildPlanMarkdown(lastValidPlan, toMarkdownLabels(i18n));
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = i18n.downloadFilename;
    a.style.display = 'none';
    document.body.appendChild(a);
    try {
      a.click();
      setStatusMessage(i18n.downloadedOk);
    } finally {
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  });

  printPdfBtn?.addEventListener('click', () => {
    if (!lastValidPlan) return;
    window.print();
  });

  applyDefaults();
  recalculate();
}

initExamCalculator();
