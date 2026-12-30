/**
 * Writer SQLite 3 binario puro TypeScript (write-once bulk loader, zero WASM).
 * Produce database SQLite 3 (page size 4096, UTF-8, schema format 4) compatibili con
 * Anki Desktop / AnkiDroid e verificati con SQLite reale (PRAGMA integrity_check).
 */

export type SqliteValue = null | number | bigint | string;

export interface SqliteTableRow {
  rowid: bigint;
  /** Colonne della tabella; per tabelle con INTEGER PRIMARY KEY, la colonna 0 deve essere null. */
  values: readonly SqliteValue[];
}

export interface SqliteTableSpec {
  name: string;
  sql: string;
  rows: readonly SqliteTableRow[];
}

export interface SqliteIndexSpec {
  name: string;
  tableName: string;
  sql: string;
  /** Voci di indice intere (colonne indicizzate + rowid finale); ordinate internamente. */
  entries: ReadonlyArray<readonly bigint[]>;
}

const PAGE_SIZE = 4096;
const OVERFLOW_DATA = PAGE_SIZE - 4; // 4092
const MAX_TABLE_LOCAL = PAGE_SIZE - 35; // 4061
const MAX_INDEX_LOCAL = Math.floor(((PAGE_SIZE - 12) * 64) / 255) - 23; // 1002
const MIN_LOCAL = Math.floor(((PAGE_SIZE - 12) * 32) / 255) - 23; // 489

const encoder = new TextEncoder();

function writeU16BE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 8) & 0xff;
  buf[offset + 1] = val & 0xff;
}

function writeU32BE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

function encodeVarint(value: bigint): Uint8Array {
  const u = BigInt.asUintN(64, value);
  if (u < 0x80n) return new Uint8Array([Number(u)]);
  if (u >= 1n << 56n) {
    const out = new Uint8Array(9);
    out[8] = Number(u & 0xffn);
    let tmp = u >> 8n;
    for (let i = 7; i >= 0; i -= 1) {
      out[i] = Number(tmp & 0x7fn) | 0x80;
      tmp >>= 7n;
    }
    return out;
  }
  const bytes: number[] = [];
  let tmp = u;
  bytes.push(Number(tmp & 0x7fn));
  tmp >>= 7n;
  while (tmp > 0n) {
    bytes.push(Number(tmp & 0x7fn) | 0x80);
    tmp >>= 7n;
  }
  bytes.reverse();
  return new Uint8Array(bytes);
}

function encodeSignedBE(val: bigint, byteCount: number): Uint8Array {
  const out = new Uint8Array(byteCount);
  let u = BigInt.asUintN(byteCount * 8, val);
  for (let i = byteCount - 1; i >= 0; i -= 1) {
    out[i] = Number(u & 0xffn);
    u >>= 8n;
  }
  return out;
}

function encodeRecord(values: readonly SqliteValue[]): Uint8Array {
  const serialChunks: Uint8Array[] = [];
  const dataChunks: Uint8Array[] = [];
  let serialLen = 0;
  let dataLen = 0;

  for (const val of values) {
    let serialType: bigint;
    let body: Uint8Array;

    if (val === null) {
      serialType = 0n;
      body = new Uint8Array(0);
    } else if (typeof val === 'string') {
      body = encoder.encode(val);
      serialType = BigInt(body.length * 2 + 13);
    } else {
      const b = typeof val === 'bigint' ? val : BigInt(Math.trunc(val));
      if (b === 0n) {
        serialType = 8n;
        body = new Uint8Array(0);
      } else if (b === 1n) {
        serialType = 9n;
        body = new Uint8Array(0);
      } else if (b >= -128n && b <= 127n) {
        serialType = 1n;
        body = encodeSignedBE(b, 1);
      } else if (b >= -32768n && b <= 32767n) {
        serialType = 2n;
        body = encodeSignedBE(b, 2);
      } else if (b >= -8388608n && b <= 8388607n) {
        serialType = 3n;
        body = encodeSignedBE(b, 3);
      } else if (b >= -2147483648n && b <= 2147483647n) {
        serialType = 4n;
        body = encodeSignedBE(b, 4);
      } else if (b >= -140737488355328n && b <= 140737488355327n) {
        serialType = 5n;
        body = encodeSignedBE(b, 6);
      } else {
        serialType = 6n;
        body = encodeSignedBE(b, 8);
      }
    }

    const stBytes = encodeVarint(serialType);
    serialChunks.push(stBytes);
    serialLen += stBytes.length;
    if (body.length > 0) {
      dataChunks.push(body);
      dataLen += body.length;
    }
  }

  let headerSize = serialLen + 1;
  while (true) {
    const hsLen = encodeVarint(BigInt(headerSize)).length;
    if (hsLen + serialLen === headerSize) break;
    headerSize = hsLen + serialLen;
  }

  const headerSizeBytes = encodeVarint(BigInt(headerSize));
  const out = new Uint8Array(headerSize + dataLen);
  let pos = 0;
  out.set(headerSizeBytes, pos);
  pos += headerSizeBytes.length;
  for (const c of serialChunks) {
    out.set(c, pos);
    pos += c.length;
  }
  for (const d of dataChunks) {
    out.set(d, pos);
    pos += d.length;
  }
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

class PageAllocator {
  readonly pages: Uint8Array[] = [];

  alloc(): { pageNum: number; buf: Uint8Array } {
    const buf = new Uint8Array(PAGE_SIZE);
    this.pages.push(buf);
    return { pageNum: this.pages.length, buf };
  }

  /** Serializza payload con eventuale catena di pagine overflow secondo SQLite §1.6. */
  packPayload(payload: Uint8Array, maxLocal: number): Uint8Array {
    if (payload.length <= maxLocal) return payload;
    const k = MIN_LOCAL + ((payload.length - MIN_LOCAL) % OVERFLOW_DATA);
    const localLen = k <= maxLocal ? k : MIN_LOCAL;

    let firstOverflow = 0;
    let prevOverflowBuf: Uint8Array | null = null;
    let offset = localLen;
    while (offset < payload.length) {
      const { pageNum, buf } = this.alloc();
      if (firstOverflow === 0) firstOverflow = pageNum;
      if (prevOverflowBuf) writeU32BE(prevOverflowBuf, 0, pageNum);
      const end = Math.min(offset + OVERFLOW_DATA, payload.length);
      buf.set(payload.subarray(offset, end), 4);
      prevOverflowBuf = buf;
      offset = end;
    }

    const out = new Uint8Array(localLen + 4);
    out.set(payload.subarray(0, localLen), 0);
    writeU32BE(out, localLen, firstOverflow);
    return out;
  }
}

function writeBTreePage(
  buf: Uint8Array,
  headerOffset: number,
  pageType: number,
  cells: readonly Uint8Array[],
  rightMostChild?: number
): void {
  const isInterior = pageType === 0x05 || pageType === 0x02;
  const headerLen = isInterior ? 12 : 8;
  buf[headerOffset] = pageType;
  writeU16BE(buf, headerOffset + 1, 0); // first freeblock
  writeU16BE(buf, headerOffset + 3, cells.length);
  buf[headerOffset + 7] = 0; // fragmented free bytes
  if (isInterior) {
    writeU32BE(buf, headerOffset + 8, rightMostChild ?? 0);
  }

  let contentStart = PAGE_SIZE;
  const ptrBase = headerOffset + headerLen;
  for (let i = 0; i < cells.length; i += 1) {
    const cell = cells[i]!;
    contentStart -= cell.length;
    buf.set(cell, contentStart);
    writeU16BE(buf, ptrBase + i * 2, contentStart);
  }
  writeU16BE(buf, headerOffset + 5, contentStart);
}

function buildTableBTree(
  allocator: PageAllocator,
  rows: readonly SqliteTableRow[]
): number {
  if (rows.length === 0) {
    const { pageNum, buf } = allocator.alloc();
    writeBTreePage(buf, 0, 0x0d, []);
    return pageNum;
  }

  const sorted = [...rows].sort((a, b) => (a.rowid < b.rowid ? -1 : a.rowid > b.rowid ? 1 : 0));
  const leafUsable = PAGE_SIZE - 8;

  type TableNode = { pageNum: number; maxRowid: bigint };
  let level: TableNode[] = [];

  let curCells: Uint8Array[] = [];
  let curBytes = 0;
  let curMaxRowid = 0n;

  const flushLeaf = () => {
    const { pageNum, buf } = allocator.alloc();
    writeBTreePage(buf, 0, 0x0d, curCells);
    level.push({ pageNum, maxRowid: curMaxRowid });
    curCells = [];
    curBytes = 0;
  };

  for (const row of sorted) {
    const payload = encodeRecord(row.values);
    const body = allocator.packPayload(payload, MAX_TABLE_LOCAL);
    const cell = concatBytes(encodeVarint(BigInt(payload.length)), encodeVarint(row.rowid), body);
    const needed = 2 + cell.length;
    if (curCells.length > 0 && curBytes + needed > leafUsable) {
      flushLeaf();
    }
    curCells.push(cell);
    curBytes += needed;
    curMaxRowid = row.rowid;
  }
  if (curCells.length > 0) flushLeaf();

  const interiorUsable = PAGE_SIZE - 12;
  while (level.length > 1) {
    const nextLevel: TableNode[] = [];
    let i = 0;
    while (i < level.length) {
      const cells: Uint8Array[] = [];
      let bytes = 0;
      // Garantisce almeno 1 cella + rightmost child per ogni pagina interna (mai pagina con 1 solo figlio)
      while (i < level.length - 1) {
        const child = level[i]!;
        const ptr = new Uint8Array(4);
        writeU32BE(ptr, 0, child.pageNum);
        const cell = concatBytes(ptr, encodeVarint(child.maxRowid));
        const needed = 2 + cell.length;
        const remainingAfterThis = level.length - (i + 1);
        if (cells.length > 0 && bytes + needed > interiorUsable) break;
        // Se chiudere dopo questo figlio lasciasse esattamente 1 figlio isolato per la pagina successiva, fermati ora
        if (cells.length > 0 && remainingAfterThis === 2) {
          const nextChild = level[i + 1]!;
          const nextPtr = new Uint8Array(4);
          writeU32BE(nextPtr, 0, nextChild.pageNum);
          const nextCell = concatBytes(nextPtr, encodeVarint(nextChild.maxRowid));
          if (bytes + needed + 2 + nextCell.length > interiorUsable) break;
        }
        cells.push(cell);
        bytes += needed;
        i += 1;
      }
      const rightMost = level[i]!;
      i += 1;
      const { pageNum, buf } = allocator.alloc();
      writeBTreePage(buf, 0, 0x05, cells, rightMost.pageNum);
      nextLevel.push({ pageNum, maxRowid: rightMost.maxRowid });
    }
    level = nextLevel;
  }

  return level[0]!.pageNum;
}

function compareBigIntTuples(a: readonly bigint[], b: readonly bigint[]): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const va = a[i]!;
    const vb = b[i]!;
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  return a.length - b.length;
}

function buildIndexBTree(
  allocator: PageAllocator,
  entries: ReadonlyArray<readonly bigint[]>
): number {
  if (entries.length === 0) {
    const { pageNum, buf } = allocator.alloc();
    writeBTreePage(buf, 0, 0x0a, []);
    return pageNum;
  }

  const sorted = [...entries].sort(compareBigIntTuples);
  const encodedPayloads = sorted.map((e) => encodeRecord(e));
  const leafCells = encodedPayloads.map((p) => {
    const body = allocator.packPayload(p, MAX_INDEX_LOCAL);
    return concatBytes(encodeVarint(BigInt(p.length)), body);
  });

  const leafUsable = PAGE_SIZE - 8;
  let totalLeafBytes = 0;
  for (const c of leafCells) totalLeafBytes += 2 + c.length;
  if (totalLeafBytes <= leafUsable) {
    const { pageNum, buf } = allocator.alloc();
    writeBTreePage(buf, 0, 0x0a, leafCells);
    return pageNum;
  }

  // Costruzione foglia multi-pagina con separatori promossi al livello interno (senza duplicati né foglie vuote)
  let children: number[] = [];
  let separators: Uint8Array[] = []; // leafCell bytes (senza leftChild pointer)

  let idx = 0;
  while (idx < leafCells.length) {
    const pageCells: Uint8Array[] = [];
    let bytes = 0;
    while (idx < leafCells.length) {
      const cell = leafCells[idx]!;
      const needed = 2 + cell.length;
      if (pageCells.length > 0 && bytes + needed > leafUsable) break;
      pageCells.push(cell);
      bytes += needed;
      idx += 1;
    }

    if (idx < leafCells.length) {
      if (idx === leafCells.length - 1) {
        // Solo 1 elemento rimasto: promuovi l'ultimo della foglia corrente come separatore
        // così l'ultima foglia avrà almeno 1 cella!
        const sep = pageCells.pop()!;
        const { pageNum, buf } = allocator.alloc();
        writeBTreePage(buf, 0, 0x0a, pageCells);
        children.push(pageNum);
        separators.push(sep);
      } else {
        const { pageNum, buf } = allocator.alloc();
        writeBTreePage(buf, 0, 0x0a, pageCells);
        children.push(pageNum);
        separators.push(leafCells[idx]!);
        idx += 1;
      }
    } else {
      const { pageNum, buf } = allocator.alloc();
      writeBTreePage(buf, 0, 0x0a, pageCells);
      children.push(pageNum);
    }
  }

  const interiorUsable = PAGE_SIZE - 12;
  while (children.length > 1) {
    const nextChildren: number[] = [];
    const nextSeparators: Uint8Array[] = [];

    // Prepara le celle interne candidate (4 byte leftChild + separator payload)
    let k = 0;
    while (k < separators.length) {
      const pageCells: Uint8Array[] = [];
      let bytes = 0;
      const startK = k;

      while (k < separators.length) {
        const ptr = new Uint8Array(4);
        writeU32BE(ptr, 0, children[k]!);
        const cell = concatBytes(ptr, separators[k]!);
        const needed = 2 + cell.length;
        if (pageCells.length > 0 && bytes + needed > interiorUsable) break;
        pageCells.push(cell);
        bytes += needed;
        k += 1;
      }

      if (k < separators.length) {
        // Se rimanesse 0 separatori dopo aver promosso separators[k] (cioè solo 1 figlio residuo), arretra di 1
        if (k === separators.length - 1 && pageCells.length > 1) {
          pageCells.pop();
          k -= 1;
        }
        const rightChild = children[k]!;
        const promotedSep = separators[k]!;
        k += 1;
        const { pageNum, buf } = allocator.alloc();
        writeBTreePage(buf, 0, 0x02, pageCells, rightChild);
        nextChildren.push(pageNum);
        nextSeparators.push(promotedSep);
      } else {
        const rightChild = children[k]!;
        const { pageNum, buf } = allocator.alloc();
        writeBTreePage(buf, 0, 0x02, pageCells, rightChild);
        nextChildren.push(pageNum);
        if (startK === k) break;
      }
    }

    children = nextChildren;
    separators = nextSeparators;
  }

  return children[0]!;
}

export function buildSqliteDatabase(
  tables: readonly SqliteTableSpec[],
  indexes: readonly SqliteIndexSpec[]
): Uint8Array {
  const allocator = new PageAllocator();
  // Riserva Page 1 per l'header SQLite (100 byte) + sqlite_master
  const page1 = allocator.alloc();

  const masterRows: Array<{ rowid: bigint; values: readonly SqliteValue[] }> = [];
  let masterRowid = 1n;

  for (const table of tables) {
    const rootPage = buildTableBTree(allocator, table.rows);
    masterRows.push({
      rowid: masterRowid++,
      values: ['table', table.name, table.name, rootPage, table.sql],
    });
  }

  for (const index of indexes) {
    const rootPage = buildIndexBTree(allocator, index.entries);
    masterRows.push({
      rowid: masterRowid++,
      values: ['index', index.name, index.tableName, rootPage, index.sql],
    });
  }

  // Scrive header 100 byte su Page 1
  const h = page1.buf;
  h.set(encoder.encode('SQLite format 3\0'), 0);
  writeU16BE(h, 16, PAGE_SIZE);
  h[18] = 1; // legacy write version
  h[19] = 1; // legacy read version
  h[20] = 0; // reserved bytes per page
  h[21] = 64; // max embedded payload fraction
  h[22] = 32; // min embedded payload fraction
  h[23] = 32; // leaf payload fraction
  writeU32BE(h, 24, 1); // file change counter
  writeU32BE(h, 28, allocator.pages.length); // total page count
  writeU32BE(h, 32, 0); // first freelist trunk
  writeU32BE(h, 36, 0); // total freelist pages
  writeU32BE(h, 40, 1); // schema cookie
  writeU32BE(h, 44, 4); // schema format 4
  writeU32BE(h, 48, 0); // default page cache size
  writeU32BE(h, 52, 0); // largest root b-tree page
  writeU32BE(h, 56, 1); // UTF-8 text encoding
  writeU32BE(h, 60, 0); // user version
  writeU32BE(h, 64, 0); // incremental vacuum
  writeU32BE(h, 68, 0); // application id
  writeU32BE(h, 92, 1); // version-valid-for
  writeU32BE(h, 96, 3045000); // SQLite 3.45.0

  // Serializza sqlite_master come foglia table B-tree a offset 100 su Page 1
  const masterCells: Uint8Array[] = [];
  for (const row of masterRows) {
    const payload = encodeRecord(row.values);
    const body = allocator.packPayload(payload, MAX_TABLE_LOCAL);
    masterCells.push(concatBytes(encodeVarint(BigInt(payload.length)), encodeVarint(row.rowid), body));
  }
  // Aggiorna pageCount se sqlite_master avesse allocato pagine di overflow
  writeU32BE(h, 28, allocator.pages.length);
  writeBTreePage(h, 100, 0x0d, masterCells);

  const output = new Uint8Array(allocator.pages.length * PAGE_SIZE);
  for (let i = 0; i < allocator.pages.length; i += 1) {
    output.set(allocator.pages[i]!, i * PAGE_SIZE);
  }
  return output;
}
