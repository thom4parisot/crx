import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";

/**
 * @typedef {object} ReadEntry
 * @property {string} path
 * @property {Buffer} content
 * @property {number} method
 * @property {number} flags
 * @property {number} time
 * @property {number} date
 */

/**
 * Small zip reader for tests: starts from the end of central directory,
 * checks it against the local headers, inflates and verifies the CRC.
 *
 * @param {Buffer} buf
 * @returns {ReadEntry[]}
 */
export function readZip(buf) {
  const eocd = buf.length - 22;
  assert.equal(buf.readUInt32LE(eocd), 0x06054b50, "end of central directory signature");
  const count = buf.readUInt16LE(eocd + 10);
  assert.equal(buf.readUInt16LE(eocd + 8), count);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  assert.equal(cdOffset + cdSize, eocd, "contiguous central directory");

  /** @type {ReadEntry[]} */
  const entries = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50, "central header signature");
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const time = buf.readUInt16LE(p + 12);
    const date = buf.readUInt16LE(p + 14);
    const crc = buf.readUInt32LE(p + 16);
    const compressedSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLength = buf.readUInt16LE(p + 28);
    const extraLength = buf.readUInt16LE(p + 30);
    const commentLength = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLength);

    assert.equal(buf.readUInt32LE(localOffset), 0x04034b50, "local header signature");
    assert.equal(buf.readUInt16LE(localOffset + 6), flags);
    assert.equal(buf.readUInt16LE(localOffset + 8), method);
    assert.equal(buf.readUInt32LE(localOffset + 14), crc);
    assert.equal(buf.readUInt32LE(localOffset + 18), compressedSize);
    assert.equal(buf.readUInt32LE(localOffset + 22), size);
    const localNameLength = buf.readUInt16LE(localOffset + 26);
    const localExtraLength = buf.readUInt16LE(localOffset + 28);
    assert.deepEqual(buf.subarray(localOffset + 30, localOffset + 30 + localNameLength), name);
    assert.ok(method === 0 || method === 8, "known method");

    const start = localOffset + 30 + localNameLength + localExtraLength;
    const data = buf.subarray(start, start + compressedSize);
    const content = method === 8 ? inflateRawSync(data) : Buffer.from(data);
    assert.equal(content.length, size);
    assert.equal(crc32(content), crc);

    entries.push({ path: name.toString("utf8"), content, method, flags, time, date });
    p += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/**
 * Names of the files in a zip archive, sorted.
 *
 * @param {Buffer} buf
 * @returns {string[]}
 */
export function zipEntries(buf) {
  return readZip(buf)
    .map((entry) => entry.path)
    .sort();
}

/**
 * Creates a temporary directory.
 *
 * @param {string} [prefix]
 * @returns {Promise<string>}
 */
export function tmpDir(prefix = "crx-") {
  return mkdtemp(join(tmpdir(), prefix));
}
