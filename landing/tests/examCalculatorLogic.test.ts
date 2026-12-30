import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addDaysToIsoDate,
  allocateProportionally,
  buildPlanMarkdown,
  computeExamPlan,
  parseIsoDateUtc,
  sanitizeMarkdownText,
  type MarkdownLabels,
} from '../src/examCalculatorLogic.ts';

const IT_MD_LABELS: MarkdownLabels = {
  locale: 'it',
  defaultTitle: 'Piano di studio esame',
  examDateLabel: 'Data esame',
  remainingLabel: 'Da completare',
  dailyPaceLabel: 'Ritmo giornaliero',
  studyDaysLabel: 'Giorni di studio effettivi',
  bufferLabel: 'Buffer solo ripasso',
  workloadLabel: 'Sostenibilità',
  workloadNames: {
    review_only: 'Solo ripasso',
    sustainable: 'Sostenibile',
    intensive: 'Impegnativo',
    overloaded: 'Sovraccarico',
  },
  unitPlural: { pages: 'pagine', chapters: 'capitoli' },
  unitPerDay: { pages: 'pag./giorno', chapters: 'cap./giorno' },
  reviewOnlyPace: 'Solo ripasso FSRS & simulazioni',
  phasesHeading: 'Ripartizione in 3 fasi',
  phaseNames: {
    reading: 'Fase 1 — Lettura attiva & evidenziazioni',
    active_recall: 'Fase 2 — Studio attivo + Feynman & FSRS',
    buffer: 'Fase 3 — Buffer finale solo ripasso',
  },
  phaseLineTemplate: '**{name}**: {days} gg ({share}%) · {units} {unitName}',
  scheduleHeading: 'Calendario settimanale',
  weekPrefix: 'Settimana',
  daysUnit: 'gg',
  reviewTag: 'Solo ripasso',
  studyTag: 'Studio attivo',
  mixedTag: 'Studio + ripasso',
  heuristicFootnote: 'Stima euristica indicativa.',
  generatedByFooter: 'Generato con Ancora Study — https://ancora.study/calcolatore-piano-esame',
};

describe('examCalculatorLogic', () => {
  it('rifiuta date inesistenti, passate, uguali a oggi o oltre 365 giorni', () => {
    assert.equal(parseIsoDateUtc('2026-02-30'), null);
    assert.equal(parseIsoDateUtc('2026-13-01'), null);
    assert.equal(parseIsoDateUtc(''), null);
    assert.notEqual(parseIsoDateUtc('2028-02-29'), null); // anno bisestile valido

    const past = computeExamPlan({
      examName: 'Analisi',
      unit: 'pages',
      totalUnitsRaw: '300',
      completedUnitsRaw: '0',
      todayIso: '2026-12-30',
      examDateIso: '2026-12-30',
      daysPerWeekRaw: '5',
      bufferDaysRaw: '4',
    });
    assert.equal(past.ok, false);
    if (!past.ok) assert.ok(past.errors.includes('date_past'));

    const tooFar = computeExamPlan({
      examName: 'Concorso',
      unit: 'pages',
      totalUnitsRaw: '300',
      completedUnitsRaw: '0',
      todayIso: '2026-12-30',
      examDateIso: '2028-01-15',
      daysPerWeekRaw: '5',
      bufferDaysRaw: '4',
    });
    assert.equal(tooFar.ok, false);
    if (!tooFar.ok) assert.ok(tooFar.errors.includes('date_too_far'));
  });

  it('gestisce il cambio ora legale (DST) senza scarti di 1 giorno', () => {
    // Passaggio all'ora legale UE (ultima domenica di marzo 2027: 28 marzo)
    const dstSpring = computeExamPlan({
      examName: 'Fisica',
      unit: 'pages',
      totalUnitsRaw: '140',
      completedUnitsRaw: '0',
      todayIso: '2027-03-20',
      examDateIso: '2027-04-03',
      daysPerWeekRaw: '7',
      bufferDaysRaw: '0',
    });
    assert.equal(dstSpring.ok, true);
    if (dstSpring.ok) {
      assert.equal(dstSpring.plan.calendarDaysRemaining, 14);
      assert.equal(dstSpring.plan.studyDaysCount, 14);
      assert.equal(dstSpring.plan.unitsPerActiveDayExact, 10);
    }

    // Passaggio all'ora solare UE (ultima domenica di ottobre 2027: 31 ottobre)
    const dstAutumn = computeExamPlan({
      examName: 'Diritto',
      unit: 'pages',
      totalUnitsRaw: '140',
      completedUnitsRaw: '0',
      todayIso: '2027-10-25',
      examDateIso: '2027-11-08',
      daysPerWeekRaw: '7',
      bufferDaysRaw: '0',
    });
    assert.equal(dstAutumn.ok, true);
    if (dstAutumn.ok) {
      assert.equal(dstAutumn.plan.calendarDaysRemaining, 14);
      assert.equal(dstAutumn.plan.studyDaysCount, 14);
    }
  });

  it('valida input vuoti, decimali o fuori range senza NaN', () => {
    const res = computeExamPlan({
      examName: '',
      unit: 'pages',
      totalUnitsRaw: '',
      completedUnitsRaw: '12.5',
      todayIso: '2026-12-30',
      examDateIso: '2027-01-20',
      daysPerWeekRaw: '8',
      bufferDaysRaw: '20',
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.ok(res.errors.includes('total_invalid'));
      assert.ok(res.errors.includes('completed_invalid'));
      assert.ok(res.errors.includes('days_per_week_invalid'));
      assert.ok(res.errors.includes('buffer_invalid'));
    }
  });

  it('attiva la modalità valida reviewOnly quando completed >= total', () => {
    const res = computeExamPlan({
      examName: 'Biologia',
      unit: 'pages',
      totalUnitsRaw: '250',
      completedUnitsRaw: '250',
      todayIso: '2026-12-30',
      examDateIso: '2027-01-13',
      daysPerWeekRaw: '5',
      bufferDaysRaw: '4',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.plan.reviewOnly, true);
      assert.equal(res.plan.remainingUnits, 0);
      assert.equal(res.plan.workloadLevel, 'review_only');
      assert.equal(res.plan.activeStudyDays, 0);
      assert.equal(res.plan.effectiveBufferDays, res.plan.studyDaysCount);
      assert.equal(
        res.plan.weeks.reduce((sum, w) => sum + w.newUnits, 0),
        0
      );
      assert.equal(
        res.plan.phases.reduce((sum, p) => sum + p.studyDays, 0),
        res.plan.studyDaysCount
      );
    }
  });

  it('riduce automaticamente il buffer quando rimane 1 solo giorno di studio e segnala bufferAdjusted', () => {
    const res = computeExamPlan({
      examName: 'Sprint',
      unit: 'pages',
      totalUnitsRaw: '50',
      completedUnitsRaw: '',
      todayIso: '2026-12-30',
      examDateIso: '2026-12-31',
      daysPerWeekRaw: '5',
      bufferDaysRaw: '4',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.plan.studyDaysCount, 1);
      assert.equal(res.plan.effectiveBufferDays, 0);
      assert.equal(res.plan.bufferAdjusted, true);
      assert.equal(res.plan.activeStudyDays, 1);
      assert.equal(res.plan.unitsPerActiveDayCeil, 50);
      assert.equal(res.plan.workloadLevel, 'overloaded');
      assert.equal(res.plan.weeks.length, 1);
      assert.equal(res.plan.weeks[0]?.newUnits, 50);
    }
  });

  it('garantisce conservazione esatta di unità e giorni su tutte le combinazioni (1..365 gg)', () => {
    const horizons = [1, 2, 7, 10, 14, 21, 30, 60, 120, 365];
    const totals = [1, 7, 19, 120, 220, 800, 3500];
    const dpws = [1, 3, 5, 7];

    for (const h of horizons) {
      const examIso = addDaysToIsoDate('2026-12-30', h);
      for (const t of totals) {
        for (const dpw of dpws) {
          const res = computeExamPlan({
            examName: 'Test',
            unit: t <= 20 ? 'chapters' : 'pages',
            totalUnitsRaw: String(t),
            completedUnitsRaw: String(Math.floor(t / 5)),
            todayIso: '2026-12-30',
            examDateIso: examIso,
            daysPerWeekRaw: String(dpw),
            bufferDaysRaw: '4',
          });
          assert.equal(res.ok, true);
          if (!res.ok) continue;
          const p = res.plan;
          const sumWeekUnits = p.weeks.reduce((s, w) => s + w.newUnits, 0);
          const sumWeekStudyDays = p.weeks.reduce((s, w) => s + w.studyDays, 0);
          const sumWeekActive = p.weeks.reduce((s, w) => s + w.activeStudyDays, 0);
          const sumWeekBuffer = p.weeks.reduce((s, w) => s + w.bufferStudyDays, 0);
          const sumPhaseDays = p.phases.reduce((s, ph) => s + ph.studyDays, 0);
          const sumPhaseUnits = p.phases.reduce((s, ph) => s + ph.units, 0);

          assert.equal(sumWeekUnits, p.remainingUnits, `sumWeekUnits mismatch h=${h} t=${t}`);
          assert.equal(sumPhaseUnits, p.remainingUnits, `sumPhaseUnits mismatch h=${h} t=${t}`);
          assert.equal(sumWeekStudyDays, p.studyDaysCount);
          assert.equal(sumWeekActive, p.activeStudyDays);
          assert.equal(sumWeekBuffer, p.effectiveBufferDays);
          assert.equal(sumPhaseDays, p.studyDaysCount);
          assert.equal(p.weeks[p.weeks.length - 1]?.cumulativeUnitsAfter, p.totalUnits);
          for (const w of p.weeks) {
            if (w.activeStudyDays === 0) {
              assert.equal(w.newUnits, 0, 'nessuna nuova unità nelle settimane di solo buffer');
            }
          }
        }
      }
    }
  });

  it('classifica correttamente le fasce sustainable, intensive e overloaded per pagine e capitoli', () => {
    const checkLevel = (unit: 'pages' | 'chapters', total: number, days: number) => {
      const res = computeExamPlan({
        examName: 'Esame',
        unit,
        totalUnitsRaw: String(total),
        completedUnitsRaw: '0',
        todayIso: '2026-12-30',
        examDateIso: addDaysToIsoDate('2026-12-30', days),
        daysPerWeekRaw: '7',
        bufferDaysRaw: '0',
      });
      assert.equal(res.ok, true);
      return res.ok ? res.plan.workloadLevel : null;
    };

    assert.equal(checkLevel('pages', 200, 10), 'sustainable'); // 20/gg
    assert.equal(checkLevel('pages', 300, 10), 'intensive'); // 30/gg
    assert.equal(checkLevel('pages', 450, 10), 'overloaded'); // 45/gg
    assert.equal(checkLevel('chapters', 15, 10), 'sustainable'); // 1.5/gg
    assert.equal(checkLevel('chapters', 25, 10), 'intensive'); // 2.5/gg
    assert.equal(checkLevel('chapters', 40, 10), 'overloaded'); // 4.0/gg
  });

  it('sanitizza il titolo esame e genera Markdown pulito', () => {
    assert.equal(
      sanitizeMarkdownText('  ## Analisi | 1 <script>\nalert(1)\n</script>  '),
      'Analisi 1 script alert(1) /script'
    );
    const res = computeExamPlan({
      examName: '# Diritto Privato\n| Concorso <inPA>',
      unit: 'pages',
      totalUnitsRaw: '220',
      completedUnitsRaw: '0',
      todayIso: '2026-12-30',
      examDateIso: '2027-01-20',
      daysPerWeekRaw: '5',
      bufferDaysRaw: '4',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      const md = buildPlanMarkdown(res.plan, IT_MD_LABELS);
      assert.ok(md.startsWith('# Diritto Privato Concorso inPA\n'));
      assert.ok(!md.includes('<inPA>'));
      assert.ok(md.includes('- [ ] **Settimana 1**'));
      assert.ok(md.includes('https://ancora.study/calcolatore-piano-esame'));
    }
  });

  it('allocateProportionally gestisce array vuoti e somme nulle', () => {
    assert.deepEqual(allocateProportionally(10, []), []);
    assert.deepEqual(allocateProportionally(0, [1, 2, 3]), [0, 0, 0]);
    assert.deepEqual(allocateProportionally(10, [0, 0]), [0, 0]);
    assert.deepEqual(allocateProportionally(1, [1, 1, 1]), [1, 0, 0]);
  });
});
