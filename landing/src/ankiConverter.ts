import {
  buildAnkiApkg,
  buildAnkiTsv,
  buildSafeFilename,
  MAX_NOTES_PER_EXPORT,
  parseFlashcardsInput,
  type ConverterMode,
  type CsvDelimiterSetting,
  type ParseFlashcardsResult,
} from './ankiConverterLogic.ts';

interface ConverterRuntimeI18n {
  defaultDeckName: string;
  defaultInput: string;
  presets: Record<string, { deck: string; tags: string; mode: ConverterMode; text: string }>;
  modeNames: Record<'markdown' | 'csv', string>;
  delimiterNames: Record<',' | ';' | '\t', string>;
  typeNames: Record<'basic' | 'cloze', string>;
  detectedTemplate: string;
  detectedCsvTemplate: string;
  previewCapNotice: string;
  skippedNotice: string;
  extraColsNotice: string;
  truncatedNotice: string;
  emptyNotice: string;
  fileTooLargeError: string;
  fileBadExtError: string;
  fileReadError: string;
  fileLoadedStatus: string;
  apkgDownloadedStatus: string;
  tsvDownloadedStatus: string;
  exportErrorStatus: string;
  noTagsLabel: string;
  clozeCardsSuffix: string;
}

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const PREVIEW_LIMIT = 50;
const ALLOWED_EXT_RE = /\.(md|markdown|txt|csv|tsv)$/i;

function readRuntimeI18n(): ConverterRuntimeI18n | null {
  const el = document.getElementById('anki-conv-i18n');
  if (!el?.textContent) return null;
  try {
    return JSON.parse(el.textContent) as ConverterRuntimeI18n;
  } catch {
    return null;
  }
}

function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('FileReader error'));
    reader.readAsText(file, 'utf-8');
  });
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

const byId = <T extends HTMLElement = HTMLElement>(id: string): T | null =>
  document.getElementById(id) as T | null;

function initAnkiConverter(): void {
  const root = byId('anki-converter-app');
  const i18n = readRuntimeI18n();
  if (!root || !i18n) return;

  const deckInput = byId<HTMLInputElement>('anki-deck-name');
  const tagsInput = byId<HTMLInputElement>('anki-global-tags');
  const sourceInput = byId<HTMLTextAreaElement>('anki-source-input');
  const delimSelect = byId<HTMLSelectElement>('anki-csv-delimiter');
  const headerCheckbox = byId<HTMLInputElement>('anki-has-header');
  const csvOptionsRow = byId('anki-csv-options');
  const fileInput = byId<HTMLInputElement>('anki-file-input');
  const fileTriggerBtn = byId<HTMLButtonElement>('anki-file-trigger');
  const dropZone = byId('anki-drop-zone');
  const clearBtn = byId<HTMLButtonElement>('anki-clear-btn');

  const modeButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-anki-mode]')
  );
  const presetButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-anki-preset]')
  );

  const errorBox = byId('anki-error-box');
  const actionStatus = byId('anki-action-status');
  const detectedPill = byId('anki-detected-pill');
  const kpiNotes = byId('anki-kpi-notes');
  const kpiCards = byId('anki-kpi-cards');
  const kpiBasic = byId('anki-kpi-basic');
  const kpiCloze = byId('anki-kpi-cloze');
  const warningsBox = byId('anki-warnings-box');
  const previewTbody = byId('anki-preview-tbody');
  const previewWrap = byId('anki-preview-wrap');
  const emptyBox = byId('anki-empty-box');
  const previewCapNote = byId('anki-preview-cap');

  const downloadApkgBtn = byId<HTMLButtonElement>('anki-download-apkg');
  const downloadTsvBtn = byId<HTMLButtonElement>('anki-download-tsv');

  if (!deckInput || !tagsInput || !sourceInput || !delimSelect || !headerCheckbox) return;

  let currentMode: ConverterMode = 'auto';
  let lastResult: ParseFlashcardsResult | null = null;
  let debounceTimer: number | null = null;
  let statusTimer: number | null = null;
  let fileLoadSeq = 0;

  const activeModeCls =
    'min-h-touch px-2.5 py-2 rounded-xl border text-xs sidebar:text-sm font-semibold cursor-pointer bg-[#1F3A5F] text-white border-[#1F3A5F] dark:bg-[#8FB3E0] dark:text-[#121417] dark:border-[#8FB3E0] transition-colors';
  const inactiveModeCls =
    'min-h-touch px-2.5 py-2 rounded-xl border text-xs sidebar:text-sm font-semibold cursor-pointer bg-surface text-text border-border-strong hover:bg-surface-muted transition-colors';

  const showError = (msg: string | null) => {
    if (!errorBox) return;
    errorBox.hidden = !msg;
    errorBox.textContent = msg ?? '';
  };

  const showStatus = (msg: string) => {
    if (!actionStatus) return;
    actionStatus.textContent = msg;
    actionStatus.hidden = false;
    if (statusTimer !== null) window.clearTimeout(statusTimer);
    statusTimer = window.setTimeout(() => {
      actionStatus.hidden = true;
    }, 3600);
  };

  const applyModeUi = (mode: ConverterMode) => {
    currentMode = mode;
    for (const btn of modeButtons) {
      const selected = btn.dataset.ankiMode === mode;
      btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
      btn.className = selected ? activeModeCls : inactiveModeCls;
    }
  };

  const renderResult = () => {
    const res = parseFlashcardsInput(sourceInput.value, {
      mode: currentMode,
      csvDelimiter: (delimSelect.value as CsvDelimiterSetting) || 'auto',
      hasHeader: headerCheckbox.checked,
      globalTagsRaw: tagsInput.value,
    });
    lastResult = res;

    if (csvOptionsRow) {
      csvOptionsRow.hidden = currentMode === 'markdown' || (currentMode === 'auto' && res.detectedMode === 'markdown');
    }

    if (detectedPill) {
      if (res.detectedMode === 'csv' && res.detectedDelimiter) {
        detectedPill.textContent = i18n.detectedCsvTemplate
          .replace('{mode}', i18n.modeNames.csv)
          .replace('{delim}', i18n.delimiterNames[res.detectedDelimiter]);
      } else {
        detectedPill.textContent = i18n.detectedTemplate.replace(
          '{mode}',
          i18n.modeNames[res.detectedMode]
        );
      }
    }

    if (kpiNotes) kpiNotes.textContent = String(res.cards.length);
    if (kpiCards) kpiCards.textContent = String(res.totalAnkiCards);
    if (kpiBasic) kpiBasic.textContent = String(res.basicCount);
    if (kpiCloze) kpiCloze.textContent = String(res.clozeCount);

    const hasCards = res.cards.length > 0;
    if (downloadApkgBtn) downloadApkgBtn.disabled = !hasCards;
    if (downloadTsvBtn) downloadTsvBtn.disabled = !hasCards;
    if (previewWrap) previewWrap.hidden = !hasCards;
    if (emptyBox) {
      emptyBox.hidden = hasCards;
      if (!hasCards) emptyBox.textContent = i18n.emptyNotice;
    }

    if (warningsBox) {
      const notes: string[] = [];
      if (res.skippedCount > 0) {
        notes.push(i18n.skippedNotice.replace('{count}', String(res.skippedCount)));
      }
      if (res.extraColumnsIgnored > 0) {
        notes.push(i18n.extraColsNotice.replace('{count}', String(res.extraColumnsIgnored)));
      }
      if (res.truncatedByLimit) {
        notes.push(i18n.truncatedNotice.replace('{max}', String(MAX_NOTES_PER_EXPORT)));
      }
      if (notes.length > 0) {
        warningsBox.textContent = notes.join(' · ');
        warningsBox.hidden = false;
      } else {
        warningsBox.hidden = true;
        warningsBox.textContent = '';
      }
    }

    if (previewCapNote) {
      if (res.cards.length > PREVIEW_LIMIT) {
        previewCapNote.textContent = i18n.previewCapNotice
          .replace('{shown}', String(PREVIEW_LIMIT))
          .replace('{total}', String(res.cards.length));
        previewCapNote.hidden = false;
      } else {
        previewCapNote.hidden = true;
        previewCapNote.textContent = '';
      }
    }

    if (previewTbody) {
      previewTbody.replaceChildren();
      const slice = res.cards.slice(0, PREVIEW_LIMIT);
      for (let idx = 0; idx < slice.length; idx += 1) {
        const card = slice[idx]!;
        const tr = document.createElement('tr');
        tr.className = 'border-b border-divider last:border-b-0 align-top';

        const tdType = document.createElement('td');
        tdType.className = 'p-2.5 sidebar:p-3 whitespace-nowrap';
        const pill = document.createElement('span');
        pill.className =
          card.kind === 'cloze'
            ? 'inline-block px-2 py-0.5 rounded-full bg-amber-tint text-amber-text text-[11px] font-semibold'
            : 'inline-block px-2 py-0.5 rounded-full bg-surface-muted border border-border text-text text-[11px] font-semibold';
        pill.textContent =
          card.kind === 'cloze' && card.clozeOrdinals.length > 1
            ? `${i18n.typeNames.cloze} (${card.clozeOrdinals.length}${i18n.clozeCardsSuffix})`
            : i18n.typeNames[card.kind];
        tdType.appendChild(pill);

        const tdFront = document.createElement('td');
        tdFront.className = 'p-2.5 sidebar:p-3 text-text font-medium break-words max-w-[260px]';
        tdFront.textContent = card.frontPlain.slice(0, 240);

        const tdBack = document.createElement('td');
        tdBack.className = 'p-2.5 sidebar:p-3 text-text-muted break-words max-w-[260px]';
        tdBack.textContent = card.backPlain ? card.backPlain.slice(0, 240) : '—';

        const tdTags = document.createElement('td');
        tdTags.className = 'p-2.5 sidebar:p-3 text-xs text-ink break-words';
        tdTags.textContent =
          card.tags.length > 0 ? card.tags.map((t) => `#${t}`).join(' ') : i18n.noTagsLabel;

        tr.append(tdType, tdFront, tdBack, tdTags);
        previewTbody.appendChild(tr);
      }
    }
  };

  const scheduleRender = () => {
    if (debounceTimer !== null) window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(renderResult, 80);
  };

  const handleFile = async (file: File) => {
    showError(null);
    if (!ALLOWED_EXT_RE.test(file.name)) {
      showError(i18n.fileBadExtError);
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      showError(i18n.fileTooLargeError);
      return;
    }
    const seq = ++fileLoadSeq;
    try {
      const content = await readFileAsText(file);
      if (seq !== fileLoadSeq) return;
      sourceInput.value = content;
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.csv') || lower.endsWith('.tsv')) {
        applyModeUi('csv');
      } else if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
        applyModeUi('markdown');
      } else {
        applyModeUi('auto');
      }
      renderResult();
      showStatus(i18n.fileLoadedStatus.replace('{name}', file.name));
    } catch {
      if (seq === fileLoadSeq) showError(i18n.fileReadError);
    }
  };

  for (const btn of modeButtons) {
    btn.addEventListener('click', () => {
      const m = btn.dataset.ankiMode;
      applyModeUi(m === 'markdown' || m === 'csv' ? m : 'auto');
      renderResult();
    });
  }

  for (const btn of presetButtons) {
    btn.addEventListener('click', () => {
      const id = btn.dataset.ankiPreset ?? '';
      const preset = i18n.presets[id];
      if (!preset) return;
      showError(null);
      deckInput.value = preset.deck;
      tagsInput.value = preset.tags;
      sourceInput.value = preset.text;
      delimSelect.value = 'auto';
      headerCheckbox.checked = true;
      applyModeUi(preset.mode);
      renderResult();
    });
  }

  sourceInput.addEventListener('input', scheduleRender);
  tagsInput.addEventListener('input', scheduleRender);
  delimSelect.addEventListener('change', renderResult);
  headerCheckbox.addEventListener('change', renderResult);

  fileTriggerBtn?.addEventListener('click', () => fileInput?.click());
  fileInput?.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (file) void handleFile(file);
  });

  if (dropZone) {
    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('border-ink', 'bg-ink-tint');
    });
    dropZone.addEventListener('dragleave', () => {
      dropZone.classList.remove('border-ink', 'bg-ink-tint');
    });
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('border-ink', 'bg-ink-tint');
      const file = e.dataTransfer?.files?.[0];
      if (file) void handleFile(file);
    });
  }

  clearBtn?.addEventListener('click', () => {
    showError(null);
    sourceInput.value = '';
    renderResult();
    sourceInput.focus();
  });

  downloadApkgBtn?.addEventListener('click', () => {
    if (!lastResult || lastResult.cards.length === 0) return;
    showError(null);
    try {
      const deckName = deckInput.value.trim() || i18n.defaultDeckName;
      const bytes = buildAnkiApkg(lastResult.cards, deckName);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy.buffer], { type: 'application/octet-stream' });
      const filename = buildSafeFilename(deckName, 'apkg');
      triggerBlobDownload(blob, filename);
      showStatus(
        i18n.apkgDownloadedStatus
          .replace('{file}', filename)
          .replace('{cards}', String(lastResult.totalAnkiCards))
      );
    } catch {
      showError(i18n.exportErrorStatus);
    }
  });

  downloadTsvBtn?.addEventListener('click', () => {
    if (!lastResult || lastResult.cards.length === 0) return;
    showError(null);
    try {
      const deckName = deckInput.value.trim() || i18n.defaultDeckName;
      const tsv = buildAnkiTsv(lastResult.cards, deckName);
      const blob = new Blob([tsv], { type: 'text/tab-separated-values;charset=utf-8' });
      const filename = buildSafeFilename(deckName, 'tsv');
      triggerBlobDownload(blob, filename);
      showStatus(i18n.tsvDownloadedStatus.replace('{file}', filename));
    } catch {
      showError(i18n.exportErrorStatus);
    }
  });

  // Stato iniziale precompilato per anteprima immediata
  deckInput.value = i18n.defaultDeckName;
  sourceInput.value = i18n.defaultInput;
  applyModeUi('auto');
  renderResult();
}

initAnkiConverter();
