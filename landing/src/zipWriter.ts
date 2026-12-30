/**
 * Writer archivio ZIP standard (metodo STORE = 0, flag UTF-8 0x0800, CRC-32 IEEE 802.3).
 * Compatibile con Anki Desktop (crate Rust zip), AnkiDroid (Java ZipInputStream) e unzip/Python zipfile.
 */

export interface ZipInputEntry {
  name: string;
  data: Uint8Array;
}

const encoder = new TextEncoder();

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    c = CRC32_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toDosDateTime(timestampMs: number): { dosTime: number; dosDate: number } {
  const d = new Date(timestampMs);
  const year = Math.max(1980, Math.min(2107, d.getUTCFullYear()));
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hours = d.getUTCHours();
  const minutes = d.getUTCMinutes();
  const seconds = Math.floor(d.getUTCSeconds() / 2);
  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

function writeU16LE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
}

function writeU32LE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
  buf[offset + 2] = (val >>> 16) & 0xff;
  buf[offset + 3] = (val >>> 24) & 0xff;
}

export function buildZipArchive(
  entries: readonly ZipInputEntry[],
  nowMs: number = Date.now()
): Uint8Array {
  const { dosTime, dosDate } = toDosDateTime(nowMs);
  const prepared = entries.map((e) => {
    const nameBytes = encoder.encode(e.name);
    const checksum = crc32(e.data);
    return { nameBytes, data: e.data, checksum };
  });

  let localTotal = 0;
  let centralTotal = 0;
  for (const item of prepared) {
    localTotal += 30 + item.nameBytes.length + item.data.length;
    centralTotal += 46 + item.nameBytes.length;
  }

  const out = new Uint8Array(localTotal + centralTotal + 22);
  const localOffsets: number[] = [];
  let pos = 0;

  for (const item of prepared) {
    localOffsets.push(pos);
    writeU32LE(out, pos, 0x04034b50); // Local file header signature
    writeU16LE(out, pos + 4, 20); // Version needed to extract (2.0)
    writeU16LE(out, pos + 6, 0x0800); // General purpose flag: UTF-8 filename, no data descriptor
    writeU16LE(out, pos + 8, 0); // Compression method: STORE
    writeU16LE(out, pos + 10, dosTime);
    writeU16LE(out, pos + 12, dosDate);
    writeU32LE(out, pos + 14, item.checksum);
    writeU32LE(out, pos + 18, item.data.length);
    writeU32LE(out, pos + 22, item.data.length);
    writeU16LE(out, pos + 26, item.nameBytes.length);
    writeU16LE(out, pos + 28, 0); // Extra field length
    pos += 30;
    out.set(item.nameBytes, pos);
    pos += item.nameBytes.length;
    out.set(item.data, pos);
    pos += item.data.length;
  }

  const centralDirOffset = pos;
  for (let i = 0; i < prepared.length; i += 1) {
    const item = prepared[i]!;
    writeU32LE(out, pos, 0x02014b50); // Central directory header signature
    writeU16LE(out, pos + 4, 20); // Version made by (DOS 2.0)
    writeU16LE(out, pos + 6, 20); // Version needed
    writeU16LE(out, pos + 8, 0x0800); // UTF-8
    writeU16LE(out, pos + 10, 0); // STORE
    writeU16LE(out, pos + 12, dosTime);
    writeU16LE(out, pos + 14, dosDate);
    writeU32LE(out, pos + 16, item.checksum);
    writeU32LE(out, pos + 20, item.data.length);
    writeU32LE(out, pos + 24, item.data.length);
    writeU16LE(out, pos + 28, item.nameBytes.length);
    writeU16LE(out, pos + 30, 0); // Extra length
    writeU16LE(out, pos + 32, 0); // Comment length
    writeU16LE(out, pos + 34, 0); // Disk number start
    writeU16LE(out, pos + 36, 0); // Internal attrs
    writeU32LE(out, pos + 38, 0); // External attrs
    writeU32LE(out, pos + 42, localOffsets[i]!);
    pos += 46;
    out.set(item.nameBytes, pos);
    pos += item.nameBytes.length;
  }

  // End of Central Directory (EOCD)
  writeU32LE(out, pos, 0x06054b50);
  writeU16LE(out, pos + 4, 0); // Disk number
  writeU16LE(out, pos + 6, 0); // Central dir start disk
  writeU16LE(out, pos + 8, prepared.length);
  writeU16LE(out, pos + 10, prepared.length);
  writeU32LE(out, pos + 12, centralTotal);
  writeU32LE(out, pos + 16, centralDirOffset);
  writeU16LE(out, pos + 20, 0); // Comment length

  return out;
}
