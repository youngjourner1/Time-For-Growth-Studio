/**
 * Minimal browser-side ZIP writer using the ZIP "store" method (no compression).
 * It avoids an extra package dependency and is suitable for generated text and media assets.
 */
export type ZipEntry = { path: string; content: string | Uint8Array };

const encoder = new TextEncoder();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function put16(view: DataView, offset: number, value: number) {
  view.setUint16(offset, value & 0xffff, true);
}

function put32(view: DataView, offset: number, value: number) {
  view.setUint32(offset, value >>> 0, true);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

export function createZip(entries: ZipEntry[]): Uint8Array {
  if (!entries.length) throw new Error("There are no files to export.");
  if (entries.length > 65_535) throw new Error("The export contains too many files for a standard ZIP archive.");

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;

  for (const entry of entries) {
    const normalizedPath = entry.path.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!normalizedPath || normalizedPath.split("/").some((part) => part === "..")) {
      throw new Error("The export contains an invalid file path.");
    }
    const name = encoder.encode(normalizedPath);
    const body = typeof entry.content === "string" ? encoder.encode(entry.content) : entry.content;
    if (name.length > 65_535 || body.length > 0xffffffff) {
      throw new Error(`The export file is too large: ${normalizedPath}`);
    }
    const checksum = crc32(body);
    const now = new Date();
    const year = Math.max(1980, Math.min(2107, now.getFullYear()));
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
    const dosDate = ((year - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

    const local = new Uint8Array(30 + name.length + body.length);
    const localView = new DataView(local.buffer);
    put32(localView, 0, 0x04034b50);
    put16(localView, 4, 20);
    put16(localView, 6, 0x0800); // UTF-8 file names
    put16(localView, 8, 0); // store, no compression
    put16(localView, 10, dosTime);
    put16(localView, 12, dosDate);
    put32(localView, 14, checksum);
    put32(localView, 18, body.length);
    put32(localView, 22, body.length);
    put16(localView, 26, name.length);
    put16(localView, 28, 0);
    local.set(name, 30);
    local.set(body, 30 + name.length);
    localParts.push(local);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    put32(centralView, 0, 0x02014b50);
    put16(centralView, 4, 20);
    put16(centralView, 6, 20);
    put16(centralView, 8, 0x0800);
    put16(centralView, 10, 0);
    put16(centralView, 12, dosTime);
    put16(centralView, 14, dosDate);
    put32(centralView, 16, checksum);
    put32(centralView, 20, body.length);
    put32(centralView, 24, body.length);
    put16(centralView, 28, name.length);
    put16(centralView, 30, 0);
    put16(centralView, 32, 0);
    put16(centralView, 34, 0);
    put16(centralView, 36, 0);
    put32(centralView, 38, 0);
    put32(centralView, 42, localOffset);
    central.set(name, 46);
    centralParts.push(central);
    localOffset += local.length;
  }

  const centralDirectory = concat(centralParts);
  if (localOffset > 0xffffffff || centralDirectory.length > 0xffffffff) {
    throw new Error("The export is too large for a standard ZIP archive.");
  }
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  put32(endView, 0, 0x06054b50);
  put16(endView, 4, 0);
  put16(endView, 6, 0);
  put16(endView, 8, entries.length);
  put16(endView, 10, entries.length);
  put32(endView, 12, centralDirectory.length);
  put32(endView, 16, localOffset);
  put16(endView, 20, 0);

  return concat([...localParts, centralDirectory, end]);
}
