import { crc32, deflateRawSync } from "node:zlib";

/**
 * @typedef {object} ZipEntry
 * @property {string} path Path in the archive, with `/` or `\` separators.
 * @property {Uint8Array} content File content.
 */

/**
 * @typedef {object} ZipOptions
 * @property {Date} [mtime] Modification date of every entry, read in UTC.
 *   Defaults to 1980-01-01T00:00:00Z, for reproducible archives.
 */

const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY_SIGNATURE = 0x06054b50;

const LOCAL_HEADER_SIZE = 30;
const CENTRAL_HEADER_SIZE = 46;
const END_OF_CENTRAL_DIRECTORY_SIZE = 22;

/** Version 2.0: needed for deflate, "made by" MS-DOS (high byte 0). */
const ZIP_VERSION = 20;
/** Bit 11: file names are encoded in UTF-8. */
const FLAG_UTF8 = 0x0800;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;

const MAX_UINT16 = 0xffff;
const MAX_UINT32 = 0xffffffff;

const DEFAULT_MTIME = new Date(Date.UTC(1980, 0, 1));

const ZIP64_ERROR = "zip64 is not supported";

/**
 * Creates a zip archive in memory.
 *
 * Each file is deflated (level 9), or stored as is when deflate does not make
 * it smaller. Directories are implicit: only files get an entry. No zip64:
 * archives over 4 GiB or 65,535 entries throw an error.
 *
 * @param {Iterable<ZipEntry>} entries
 * @param {ZipOptions} [options]
 * @returns {Buffer}
 */
export function zip(entries, { mtime = DEFAULT_MTIME } = {}) {
  const { time, date } = toDosDateTime(mtime);

  /** @type {Uint8Array[]} */
  const chunks = [];
  /** @type {Buffer[]} */
  const centralHeaders = [];
  /** @type {Set<string>} */
  const seen = new Set();
  let offset = 0;

  for (const entry of entries) {
    const path = normalizePath(entry?.path);
    if (seen.has(path)) {
      throw new Error(`Duplicate path in archive: ${path}`);
    }
    seen.add(path);

    const content = entry.content;
    if (!(content instanceof Uint8Array)) {
      throw new TypeError(`Content of ${path} must be a Uint8Array.`);
    }
    if (content.byteLength > MAX_UINT32) {
      throw new RangeError(`${path} is over 4 GiB: ${ZIP64_ERROR}.`);
    }

    const name = Buffer.from(path, "utf8");
    if (name.length > MAX_UINT16) {
      throw new RangeError(`Path is too long: ${path.slice(0, 64)}…`);
    }

    const deflated = deflateRawSync(content, { level: 9 });
    const useDeflate = deflated.length < content.byteLength;
    const data = useDeflate ? deflated : content;

    const fields = {
      method: useDeflate ? METHOD_DEFLATE : METHOD_STORE,
      time,
      date,
      checksum: crc32(content),
      compressedSize: data.byteLength,
      size: content.byteLength,
      nameLength: name.length,
    };

    chunks.push(localHeader(fields), name, data);
    centralHeaders.push(centralHeader(fields, offset), name);
    offset += LOCAL_HEADER_SIZE + name.length + data.byteLength;
  }

  if (seen.size > MAX_UINT16) {
    throw new RangeError(`More than 65,535 files: ${ZIP64_ERROR}.`);
  }

  const centralDirectorySize = centralHeaders.reduce((sum, b) => sum + b.length, 0);
  // Reaching this limit takes several GiB of memory: not covered by tests.
  /* node:coverage disable */
  if (offset + centralDirectorySize > MAX_UINT32) {
    throw new RangeError(`Archive is over 4 GiB: ${ZIP64_ERROR}.`);
  }
  /* node:coverage enable */

  return Buffer.concat([
    ...chunks,
    ...centralHeaders,
    endOfCentralDirectory(seen.size, centralDirectorySize, offset),
  ]);
}

/**
 * @typedef {object} HeaderFields
 * @property {number} method
 * @property {number} time
 * @property {number} date
 * @property {number} checksum
 * @property {number} compressedSize
 * @property {number} size
 * @property {number} nameLength
 */

/**
 * @param {HeaderFields} f
 * @returns {Buffer}
 */
function localHeader(f) {
  const b = Buffer.alloc(LOCAL_HEADER_SIZE);
  b.writeUInt32LE(LOCAL_HEADER_SIGNATURE, 0);
  b.writeUInt16LE(ZIP_VERSION, 4);
  b.writeUInt16LE(FLAG_UTF8, 6);
  b.writeUInt16LE(f.method, 8);
  b.writeUInt16LE(f.time, 10);
  b.writeUInt16LE(f.date, 12);
  b.writeUInt32LE(f.checksum, 14);
  b.writeUInt32LE(f.compressedSize, 18);
  b.writeUInt32LE(f.size, 22);
  b.writeUInt16LE(f.nameLength, 26);
  // 28: extra field length, 0.
  return b;
}

/**
 * @param {HeaderFields} f
 * @param {number} offset Position of the matching local header.
 * @returns {Buffer}
 */
function centralHeader(f, offset) {
  const b = Buffer.alloc(CENTRAL_HEADER_SIZE);
  b.writeUInt32LE(CENTRAL_HEADER_SIGNATURE, 0);
  b.writeUInt16LE(ZIP_VERSION, 4);
  b.writeUInt16LE(ZIP_VERSION, 6);
  b.writeUInt16LE(FLAG_UTF8, 8);
  b.writeUInt16LE(f.method, 10);
  b.writeUInt16LE(f.time, 12);
  b.writeUInt16LE(f.date, 14);
  b.writeUInt32LE(f.checksum, 16);
  b.writeUInt32LE(f.compressedSize, 20);
  b.writeUInt32LE(f.size, 24);
  b.writeUInt16LE(f.nameLength, 28);
  // 30 extra, 32 comment, 34 disk, 36 internal attributes,
  // 38 external attributes: all 0.
  b.writeUInt32LE(offset, 42);
  return b;
}

/**
 * @param {number} count
 * @param {number} size
 * @param {number} offset
 * @returns {Buffer}
 */
function endOfCentralDirectory(count, size, offset) {
  const b = Buffer.alloc(END_OF_CENTRAL_DIRECTORY_SIZE);
  b.writeUInt32LE(END_OF_CENTRAL_DIRECTORY_SIGNATURE, 0);
  // 4 disk number, 6 disk of the central directory: 0.
  b.writeUInt16LE(count, 8);
  b.writeUInt16LE(count, 10);
  b.writeUInt32LE(size, 12);
  b.writeUInt32LE(offset, 16);
  // 20 comment length: 0.
  return b;
}

/**
 * Converts a date to MS-DOS date and time (2 second precision, UTC).
 *
 * @param {Date} d
 * @returns {{ time: number, date: number }}
 */
function toDosDateTime(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) {
    throw new TypeError("mtime must be a valid date.");
  }
  const year = d.getUTCFullYear();
  if (year < 1980 || year > 2107) {
    throw new RangeError("mtime must be between 1980 and 2107.");
  }
  return {
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}

/**
 * Turns separators into `/`, removes leading `./` and `/`, rejects empty
 * paths and paths escaping the archive.
 *
 * @param {unknown} path
 * @returns {string}
 */
function normalizePath(path) {
  if (typeof path !== "string") {
    throw new TypeError("Each entry needs a string path.");
  }
  const segments = path
    .replaceAll("\\", "/")
    .split("/")
    .filter((s) => s !== "" && s !== ".");
  if (segments.length === 0) {
    throw new Error(`Empty path: ${JSON.stringify(path)}`);
  }
  if (segments.includes("..")) {
    throw new Error(`Path escapes the archive: ${path}`);
  }
  return segments.join("/");
}
