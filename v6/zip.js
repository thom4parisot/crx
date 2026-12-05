import { crc32, deflateRawSync } from "node:zlib";

/**
 * @typedef {object} ZipEntry
 * @property {string} path Chemin dans l'archive, séparateurs `/` ou `\`.
 * @property {Uint8Array} content Contenu du fichier.
 */

/**
 * @typedef {object} ZipOptions
 * @property {Date} [mtime] Date de modification appliquée à toutes les
 *   entrées, lue en UTC. Par défaut 1980-01-01T00:00:00Z, pour une archive
 *   reproductible.
 */

const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY_SIGNATURE = 0x06054b50;

const LOCAL_HEADER_SIZE = 30;
const CENTRAL_HEADER_SIZE = 46;
const END_OF_CENTRAL_DIRECTORY_SIZE = 22;

/** Version 2.0 : nécessaire pour deflate, et fait par « MS-DOS » (octet haut 0). */
const ZIP_VERSION = 20;
/** Bit 11 : noms de fichiers encodés en UTF-8. */
const FLAG_UTF8 = 0x0800;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;

const MAX_UINT16 = 0xffff;
const MAX_UINT32 = 0xffffffff;

const DEFAULT_MTIME = new Date(Date.UTC(1980, 0, 1));

/**
 * Crée une archive zip en mémoire.
 *
 * Chaque fichier est compressé en deflate (niveau 9), ou stocké tel quel si la
 * compression ne fait rien gagner. Les dossiers sont implicites : seuls les
 * fichiers ont une entrée. Pas de zip64 : au-delà de 4 Gio ou 65 535 entrées,
 * une erreur est levée.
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
      throw new Error(`Chemin en double dans l'archive : ${path}`);
    }
    seen.add(path);

    const content = entry.content;
    if (!(content instanceof Uint8Array)) {
      throw new TypeError(`Le contenu de ${path} doit être un Uint8Array.`);
    }
    if (content.byteLength > MAX_UINT32) {
      throw new RangeError(
        `${path} dépasse 4 Gio : le format zip64 n'est pas pris en charge.`
      );
    }

    const name = Buffer.from(path, "utf8");
    if (name.length > MAX_UINT16) {
      throw new RangeError(`Chemin trop long : ${path}`);
    }

    const deflated = deflateRawSync(content, { level: 9 });
    const useDeflate = deflated.length < content.byteLength;
    const data = useDeflate ? deflated : content;
    const method = useDeflate ? METHOD_DEFLATE : METHOD_STORE;
    const checksum = crc32(content);

    const fields = {
      method,
      time,
      date,
      checksum,
      compressedSize: data.byteLength,
      size: content.byteLength,
      nameLength: name.length,
    };

    chunks.push(localHeader(fields), name, data);
    centralHeaders.push(centralHeader(fields, offset), name);
    offset += LOCAL_HEADER_SIZE + name.length + data.byteLength;
  }

  if (seen.size > MAX_UINT16) {
    throw new RangeError(
      "Plus de 65 535 fichiers : le format zip64 n'est pas pris en charge."
    );
  }

  const centralDirectorySize = centralHeaders.reduce((sum, b) => sum + b.length, 0);
  if (offset + centralDirectorySize > MAX_UINT32) {
    throw new RangeError(
      "L'archive dépasse 4 Gio : le format zip64 n'est pas pris en charge."
    );
  }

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
  // 28 : longueur du champ extra, 0.
  return b;
}

/**
 * @param {HeaderFields} f
 * @param {number} offset Position de l'en-tête local correspondant.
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
  // 30 extra, 32 commentaire, 34 disque, 36 attributs internes,
  // 38 attributs externes : tous à 0.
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
  // 4 numéro du disque, 6 disque du répertoire central : 0.
  b.writeUInt16LE(count, 8);
  b.writeUInt16LE(count, 10);
  b.writeUInt32LE(size, 12);
  b.writeUInt32LE(offset, 16);
  // 20 longueur du commentaire : 0.
  return b;
}

/**
 * Convertit une date en date et heure MS-DOS (précision de 2 secondes, UTC).
 *
 * @param {Date} d
 * @returns {{ time: number, date: number }}
 */
function toDosDateTime(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) {
    throw new TypeError("mtime doit être une date valide.");
  }
  const year = d.getUTCFullYear();
  if (year < 1980 || year > 2107) {
    throw new RangeError("mtime doit être comprise entre 1980 et 2107.");
  }
  return {
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}

/**
 * Passe les séparateurs en `/`, retire les `./` et `/` de tête, refuse les
 * chemins vides ou qui sortent de l'archive.
 *
 * @param {unknown} path
 * @returns {string}
 */
function normalizePath(path) {
  if (typeof path !== "string") {
    throw new TypeError("Chaque entrée doit avoir un chemin (path) textuel.");
  }
  const segments = path
    .replaceAll("\\", "/")
    .split("/")
    .filter((s) => s !== "" && s !== ".");
  if (segments.length === 0) {
    throw new Error(`Chemin vide : ${JSON.stringify(path)}`);
  }
  if (segments.includes("..")) {
    throw new Error(`Chemin hors de l'archive : ${path}`);
  }
  return segments.join("/");
}
