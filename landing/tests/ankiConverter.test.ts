import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { crc32 as nodeCrc32 } from 'node:zlib';
import {
  ankiFieldChecksum,
  buildAnkiApkg,
  buildAnkiTsv,
  buildSafeFilename,
  formatCardHtml,
  MAX_NOTES_PER_EXPORT,
  MODEL_ID_CONVERTER_BASIC,
  MODEL_ID_CONVERTER_CLOZE,
  parseFlashcardsInput,
  sha1Bytes,
} from '../src/ankiConverterLogic.ts';
import { crc32 } from '../src/zipWriter.ts';

function extractAndVerifyZip(zipBytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  // Verifica EOCD (PK\x05\x06) alla fine del file
  const eocdOffset = zipBytes.length - 22;
  assert.equal(view.getUint32(eocdOffset, true), 0x06054b50, 'EOCD signature');
  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  assert.equal(cdOffset + cdSize, eocdOffset, 'CD offset + size === EOCD');

  const files = new Map<string, Uint8Array>();
  const dec = new TextDecoder();
  let cdPos = cdOffset;
  for (let i = 0; i < entryCount; i += 1) {
    assert.equal(view.getUint32(cdPos, true), 0x02014b50, 'CD header signature');
    const compMethod = view.getUint16(cdPos + 10, true);
    assert.equal(compMethod, 0, 'STORE method');
    const cdCrc = view.getUint32(cdPos + 16, true);
    const cdSizeEntry = view.getUint32(cdPos + 20, true);
    const nameLen = view.getUint16(cdPos + 28, true);
    const localOffset = view.getUint32(cdPos + 42, true);
    const name = dec.decode(zipBytes.subarray(cdPos + 46, cdPos + 46 + nameLen));
    cdPos += 46 + nameLen;

    // Verifica Local Header corrispondente
    assert.equal(view.getUint32(localOffset, true), 0x04034b50, 'Local header signature');
    const localCrc = view.getUint32(localOffset + 14, true);
    const localSize = view.getUint32(localOffset + 18, true);
    const localNameLen = view.getUint16(localOffset + 26, true);
    assert.equal(localCrc, cdCrc);
    assert.equal(localSize, cdSizeEntry);
    assert.equal(localNameLen, nameLen);

    const dataStart = localOffset + 30 + localNameLen;
    const data = zipBytes.subarray(dataStart, dataStart + localSize);
    // Verifica CRC-32 indipendente con node:zlib
    assert.equal(localCrc, nodeCrc32(data) >>> 0, `CRC32 mismatch for ${name}`);
    files.set(name, data);
  }
  assert.equal(cdPos, eocdOffset);
  return files;
}

function verifyApkgWithRealSqlite(
  apkgBytes: Uint8Array,
  inspect?: (db: DatabaseSync) => void
): void {
  const files = extractAndVerifyZip(apkgBytes);
  assert.equal(files.size, 2);
  assert.equal(new TextDecoder().decode(files.get('media')), '{}');
  const anki2 = files.get('collection.anki2');
  assert.ok(anki2 && anki2.length >= 4096);

  const dir = mkdtempSync(join(tmpdir(), 'ancora-apkg-test-'));
  const dbPath = join(dir, 'collection.anki2');
  writeFileSync(dbPath, anki2);
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const integrity = db.prepare('PRAGMA integrity_check;').all() as Array<{
      integrity_check: string;
    }>;
    assert.deepEqual(
      integrity.map((r) => r.integrity_check),
      ['ok']
    );

    const quick = db.prepare('PRAGMA quick_check;').all() as Array<{ quick_check: string }>;
    assert.deepEqual(
      quick.map((r) => r.quick_check),
      ['ok']
    );

    // Esercita tutti i 7 indici con query ordinate
    db.prepare('SELECT id FROM notes ORDER BY usn, id').all();
    db.prepare('SELECT id FROM notes ORDER BY csum, id').all();
    db.prepare('SELECT id FROM cards ORDER BY usn, id').all();
    db.prepare('SELECT id FROM cards ORDER BY nid, id').all();
    db.prepare('SELECT id FROM cards ORDER BY did, queue, due, id').all();
    db.prepare('SELECT id FROM revlog ORDER BY usn, id').all();
    db.prepare('SELECT id FROM revlog ORDER BY cid, id').all();

    if (inspect) inspect(db);
  } finally {
    db?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('ankiConverterLogic + pure TS SQLite3/ZIP writer', () => {
  it('SHA-1 e CRC-32 coincidono bit-a-bit con node:crypto e node:zlib', () => {
    const samples = ['', 'hello', 'Algoritmo di Dijkstra — €19 · ∑(x_i) ✂️ 日本語', 'a'.repeat(500)];
    for (const s of samples) {
      const buf = new TextEncoder().encode(s);
      const ours = Buffer.from(sha1Bytes(buf)).toString('hex');
      const ref = createHash('sha1').update(buf).digest('hex');
      assert.equal(ours, ref);
      assert.equal(crc32(buf), nodeCrc32(buf) >>> 0);
      assert.equal(ankiFieldChecksum(s), BigInt(parseInt(ref.slice(0, 8), 16)));
    }
  });

  it('formatta Markdown/MathJax/Cloze senza corrompere formule, codice o valute e prevenendo XSS', () => {
    const math = formatCardHtml('Usa **$f^*(x) + g^*(x)$** e `int *p, *q;` ma costa $19 al mese <script>x</script>');
    assert.ok(math.includes('<strong>\\(f^*(x) + g^*(x)\\)</strong>'));
    assert.ok(math.includes('<code>int *p, *q;</code>'));
    assert.ok(math.includes('$19 al mese'));
    assert.ok(!math.includes('<script>'));
    assert.ok(math.includes('&lt;script&gt;x&lt;/script&gt;'));
  });

  it('parsa Markdown (::, Q:/A:, D:/R:, #, Cloze con LaTeX, #tag) senza dividere std::vector o {{c1::...}}', () => {
    const md = [
      'Cos’è `std::vector`? :: Contenitore contiguo in C++ #cpp #strutture',
      'Il teorema dice che {{c1::$\\frac{1}{2}$}} e {{secondo}} valgono sempre. #analisi',
      '',
      'D: Qual è la complessità di Dijkstra?',
      'R: $O((V + E) \\log V)$ con Heap Binario. #algoritmi',
      '',
      '## Invariante di Dijkstra',
      'Richiede pesi **non negativi** $w(u,v) \\ge 0$. #grafi',
    ].join('\n');

    const res = parseFlashcardsInput(md, {
      mode: 'auto',
      csvDelimiter: 'auto',
      hasHeader: true,
      globalTagsRaw: 'università',
    });

    assert.equal(res.detectedMode, 'markdown');
    assert.equal(res.cards.length, 4);
    assert.equal(res.basicCount, 3);
    assert.equal(res.clozeCount, 1);
    assert.equal(res.totalAnkiCards, 5); // 3 basic + 2 cloze ordinals
    assert.deepEqual(res.cards[1]?.clozeOrdinals, [0, 1]);
    assert.ok(res.cards[0]?.frontPlain.includes('std::vector'));
    assert.ok(res.cards[0]?.tags.includes('università'));
    assert.ok(res.cards[0]?.tags.includes('cpp'));
  });

  it('parsa CSV Excel italiano con BOM UTF-8, punto e virgola, virgolette e virgole interne', () => {
    const csv =
      '\uFEFFFronte;Retro;Tag\r\n' +
      '"Art. 2043 c.c., comma 1";"Risarcimento per fatto illecito, ""dolo o colpa""\r\nsu più righe";"diritto civile"\r\n' +
      '"{{c1::FSRS}}";"Scheduler moderno";studio\r\n';

    const res = parseFlashcardsInput(csv, {
      mode: 'auto',
      csvDelimiter: 'auto',
      hasHeader: true,
      globalTagsRaw: '',
    });

    assert.equal(res.detectedMode, 'csv');
    assert.equal(res.detectedDelimiter, ';');
    assert.equal(res.cards.length, 2);
    assert.equal(res.cards[0]?.frontPlain, 'Art. 2043 c.c., comma 1');
    assert.ok(res.cards[0]?.backPlain.includes('"dolo o colpa"'));
    assert.equal(res.cards[1]?.kind, 'cloze');
  });

  it('genera un .apkg valido (1 carta + misto Basic/Cloze/Unicode + deck Default) verificato con SQLite 3 reale', () => {
    const parsed = parseFlashcardsInput(
      [
        'Cos’è FSRS? :: Algoritmo di ripetizione spaziata — €0 #fsrs',
        'In {{c1::Dijkstra}} con {{c2::Heap Binario}} serve $w(u,v) \\ge 0$. #grafi',
        'Cos’è FSRS? :: Algoritmo di ripetizione spaziata — €0 #fsrs', // duplicato intenzionale -> guid univoci
      ].join('\n'),
      { mode: 'markdown', csvDelimiter: 'auto', hasHeader: true, globalTagsRaw: 'esame' }
    );

    const apkg = buildAnkiApkg(parsed.cards, 'Università::Algoritmi', 1798660000000);
    verifyApkgWithRealSqlite(apkg, (db) => {
      const col = db.prepare('SELECT id, ver, conf, models, decks FROM col').get() as {
        id: number;
        ver: number;
        conf: string;
        models: string;
        decks: string;
      };
      assert.equal(col.id, 1);
      assert.equal(col.ver, 11);
      const conf = JSON.parse(col.conf) as { curModel: number };
      assert.equal(conf.curModel, MODEL_ID_CONVERTER_BASIC);
      const models = JSON.parse(col.models) as Record<string, { name: string }>;
      assert.equal(models[String(MODEL_ID_CONVERTER_BASIC)]?.name, 'Ancora Converter Basic');
      assert.equal(models[String(MODEL_ID_CONVERTER_CLOZE)]?.name, 'Ancora Converter Cloze');

      const notes = db.prepare('SELECT id, guid, mid, usn, csum, sfld FROM notes ORDER BY id').all() as Array<{
        id: number;
        guid: string;
        mid: number;
        usn: number;
        csum: number;
        sfld: string;
      }>;
      assert.equal(notes.length, 3);
      assert.equal(notes[0]?.usn, -1);
      assert.notEqual(notes[0]?.guid, notes[2]?.guid, 'righe identiche hanno guid distinti');
      // Verifica che tutti i csum siano non negativi (unsigned 32-bit letti correttamente come int48 se >= 2^31)
      for (const n of notes) {
        assert.ok(n.csum >= 0 && n.csum <= 0xffffffff, `csum fuori range unsigned32: ${n.csum}`);
      }

      const cards = db.prepare('SELECT id, nid, ord, due FROM cards ORDER BY due').all() as Array<{
        id: number;
        nid: number;
        ord: number;
        due: number;
      }>;
      assert.equal(cards.length, 4); // 1 + 2 (cloze c1,c2) + 1
      assert.deepEqual(cards.map((c) => c.ord), [0, 0, 1, 0]);
    });

    // Verifica deck "Default" riutilizza did = 1 senza duplicare Default
    const defaultApkg = buildAnkiApkg(parsed.cards.slice(0, 1), 'Default', 1798660000000);
    verifyApkgWithRealSqlite(defaultApkg, (db) => {
      const col = db.prepare('SELECT decks FROM col').get() as { decks: string };
      const decks = JSON.parse(col.decks) as Record<string, { id: number; name: string }>;
      assert.deepEqual(Object.keys(decks), ['1']);
      const card = db.prepare('SELECT did FROM cards').get() as { did: number };
      assert.equal(card.did, 1);
    });
  });

  it('supera PRAGMA integrity_check su stress multi-pagina B-tree (3 livelli), indici multi-pagina e catene overflow > 12 KB', () => {
    // 1. Stress catena overflow > 12 KB + csum >= 2^31
    const bigText = 'Equazione € — 日本語 — ' + 'αβγδεζηθ '.repeat(1400); // > 14 KB UTF-8
    const bigParsed = parseFlashcardsInput(`Domanda lunga :: ${bigText}`, {
      mode: 'markdown',
      csvDelimiter: 'auto',
      hasHeader: false,
      globalTagsRaw: 'overflow',
    });
    const bigApkg = buildAnkiApkg(bigParsed.cards, 'Overflow Test', 1798660100000);
    verifyApkgWithRealSqlite(bigApkg, (db) => {
      const row = db.prepare('SELECT flds FROM notes').get() as { flds: string };
      assert.ok(row.flds.includes(bigText.slice(0, 200)));
      assert.ok(row.flds.length > 12000);
      assert.ok(Buffer.byteLength(row.flds, 'utf8') > 22000);
    });

    // 2. Stress 3 livelli Table B-tree (370 note * ~3.5 KB -> >350 foglie -> 0x05 -> 0x05 -> 0x0d!)
    const pad = 'x'.repeat(3400);
    const lines3Level: string[] = [];
    for (let i = 0; i < 370; i += 1) {
      lines3Level.push(`Domanda numero ${i} :: Risposta ${i} ${pad}`);
    }
    const parsed3Level = parseFlashcardsInput(lines3Level.join('\n'), {
      mode: 'markdown',
      csvDelimiter: 'auto',
      hasHeader: false,
      globalTagsRaw: 'stress',
    });
    const apkg3Level = buildAnkiApkg(parsed3Level.cards, 'Stress 3 Livelli', 1798660200000);
    verifyApkgWithRealSqlite(apkg3Level, (db) => {
      const count = db.prepare('SELECT COUNT(*) as c FROM notes').get() as { c: number };
      assert.equal(count.c, 370);
      const cardCount = db.prepare('SELECT COUNT(*) as c FROM cards').get() as { c: number };
      assert.equal(cardCount.c, 370);
    });

    // 3. Stress Index B-tree multi-livello (1.200 note corte -> indici multi-pagina)
    const lines1200: string[] = [];
    for (let i = 0; i < 1200; i += 1) {
      lines1200.push(`Card ${i} :: Answer ${i}`);
    }
    const parsed1200 = parseFlashcardsInput(lines1200.join('\n'), {
      mode: 'markdown',
      csvDelimiter: 'auto',
      hasHeader: false,
      globalTagsRaw: '',
    });
    const apkg1200 = buildAnkiApkg(parsed1200.cards, 'Stress 1200', 1798660300000);
    verifyApkgWithRealSqlite(apkg1200, (db) => {
      const count = db.prepare('SELECT COUNT(*) as c FROM notes').get() as { c: number };
      assert.equal(count.c, 1200);
      const last = db.prepare('SELECT due FROM cards ORDER BY did, queue, due DESC LIMIT 1').get() as {
        due: number;
      };
      assert.equal(last.due, 1200);
    });
  });

  it('rispetta il tetto MAX_NOTES_PER_EXPORT e genera .tsv a 5 colonne conforme ad Anki 2.1.54+', () => {
    const many = Array.from({ length: MAX_NOTES_PER_EXPORT + 5 }, (_, i) => `Q${i} :: A${i}`).join('\n');
    const parsed = parseFlashcardsInput(many, {
      mode: 'markdown',
      csvDelimiter: 'auto',
      hasHeader: false,
      globalTagsRaw: 'tag1',
    });
    assert.equal(parsed.cards.length, MAX_NOTES_PER_EXPORT);
    assert.equal(parsed.truncatedByLimit, true);

    const tsv = buildAnkiTsv(parsed.cards.slice(0, 2), 'Esame "Diritto"');
    const rows = tsv.trim().split('\n');
    assert.equal(rows[0], '#separator:tab');
    assert.equal(rows[4], '#tags column:5');
    assert.equal(rows[5]?.split('\t').length, 5);
    assert.equal(rows[5]?.split('\t')[1], 'Esame Diritto');
    assert.equal(buildSafeFilename('Università::Diritto Privato', 'apkg'), 'universita-diritto-privato.apkg');
  });
});
