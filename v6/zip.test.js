import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";
import { zip } from "./zip.js";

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
 * Petit lecteur zip de test : part de la fin du répertoire central, vérifie
 * la cohérence avec les en-têtes locaux, décompresse et contrôle le CRC.
 *
 * @param {Buffer} buf
 * @returns {ReadEntry[]}
 */
function readZip(buf) {
  const eocd = buf.length - 22;
  assert.equal(buf.readUInt32LE(eocd), 0x06054b50, "signature de fin");
  const count = buf.readUInt16LE(eocd + 10);
  assert.equal(buf.readUInt16LE(eocd + 8), count);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  assert.equal(cdOffset + cdSize, eocd, "répertoire central contigu");

  /** @type {ReadEntry[]} */
  const entries = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50, "signature centrale");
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

    assert.equal(buf.readUInt32LE(localOffset), 0x04034b50, "signature locale");
    assert.equal(buf.readUInt16LE(localOffset + 6), flags);
    assert.equal(buf.readUInt16LE(localOffset + 8), method);
    assert.equal(buf.readUInt32LE(localOffset + 14), crc);
    assert.equal(buf.readUInt32LE(localOffset + 18), compressedSize);
    assert.equal(buf.readUInt32LE(localOffset + 22), size);
    const localNameLength = buf.readUInt16LE(localOffset + 26);
    const localExtraLength = buf.readUInt16LE(localOffset + 28);
    assert.deepEqual(
      buf.subarray(localOffset + 30, localOffset + 30 + localNameLength),
      name
    );
    const start = localOffset + 30 + localNameLength + localExtraLength;
    const data = buf.subarray(start, start + compressedSize);
    const content = method === 8 ? inflateRawSync(data) : Buffer.from(data);
    assert.ok(method === 0 || method === 8, "méthode connue");
    assert.equal(content.length, size);
    assert.equal(crc32(content), crc);

    entries.push({ path: name.toString("utf8"), content, method, flags, time, date });
    p += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/**
 * Lance `unzip -t` sur l'archive, si la commande existe.
 *
 * @param {Buffer} buf
 * @returns {string | null} sortie de unzip, ou null si absent
 */
function unzipTest(buf) {
  const dir = mkdtempSync(join(tmpdir(), "crx-zip-"));
  try {
    const file = join(dir, "test.zip");
    writeFileSync(file, buf);
    return execFileSync("unzip", ["-t", file], { encoding: "utf8" });
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") {
      return null;
    }
    throw error;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const text = (/** @type {string} */ s) => new TextEncoder().encode(s);

const sample = [
  { path: "manifest.json", content: text(JSON.stringify({ name: "test", version: "1.0" })) },
  { path: "vide.txt", content: new Uint8Array(0) },
  { path: "js/lib/background.js", content: text("console.log('ok');\n".repeat(200)) },
  { path: "images/été/café ☕.png", content: text("non ASCII") },
  { path: "aléatoire.bin", content: randomBytes(4096) },
];

describe("zip()", () => {
  it("produit une archive relisible avec les mêmes contenus", () => {
    const entries = readZip(zip(sample));
    assert.deepEqual(
      entries.map((e) => [e.path, e.content]),
      sample.map((e) => [e.path, Buffer.from(e.content)])
    );
  });

  it("passe unzip -t quand unzip est disponible", (t) => {
    const output = unzipTest(zip(sample));
    if (output === null) {
      t.skip("unzip absent");
      return;
    }
    assert.match(output, /No errors detected/);
  });

  it("déclare les noms en UTF-8 (bit 11)", () => {
    for (const entry of readZip(zip(sample))) {
      assert.equal(entry.flags & 0x0800, 0x0800);
    }
  });

  it("compresse ce qui se compresse et stocke le reste", () => {
    const byPath = new Map(readZip(zip(sample)).map((e) => [e.path, e]));
    assert.equal(byPath.get("js/lib/background.js")?.method, 8);
    assert.equal(byPath.get("aléatoire.bin")?.method, 0);
    assert.equal(byPath.get("vide.txt")?.method, 0);
  });

  it("est reproductible", () => {
    assert.deepEqual(zip(sample), zip(sample));
  });

  it("date par défaut au 1er janvier 1980 et accepte mtime", () => {
    const [byDefault] = readZip(zip([sample[0]]));
    assert.equal(byDefault.date, (1 << 5) | 1);
    assert.equal(byDefault.time, 0);

    const mtime = new Date(Date.UTC(2024, 5, 15, 13, 45, 31));
    const [dated] = readZip(zip([sample[0]], { mtime }));
    assert.equal(dated.date, (44 << 9) | (6 << 5) | 15);
    assert.equal(dated.time, (13 << 11) | (45 << 5) | 15);
  });

  it("normalise les chemins", () => {
    const entries = readZip(zip([
      { path: "dossier\\fichier.js", content: text("a") },
      { path: "./a//b/./c.js", content: text("b") },
      { path: "/absolu.js", content: text("c") },
    ]));
    assert.deepEqual(entries.map((e) => e.path), [
      "dossier/fichier.js",
      "a/b/c.js",
      "absolu.js",
    ]);
  });

  it("produit une archive vide valide", () => {
    const buf = zip([]);
    assert.equal(buf.length, 22);
    assert.deepEqual(readZip(buf), []);
  });

  it("refuse les entrées invalides", () => {
    assert.throws(() => zip([{ path: "../sortie", content: text("x") }]), /hors de l'archive/);
    assert.throws(() => zip([{ path: "./", content: text("x") }]), /Chemin vide/);
    assert.throws(
      () => zip([{ path: "a", content: text("x") }, { path: "./a", content: text("y") }]),
      /en double/
    );
    assert.throws(
      () => zip([{ path: "a", content: /** @type {any} */ ("texte") }]),
      TypeError
    );
    assert.throws(() => zip([sample[0]], { mtime: new Date(Date.UTC(1979, 11, 31)) }), RangeError);
    assert.throws(() => zip([sample[0]], { mtime: new Date(NaN) }), TypeError);
  });

  it("refuse les fichiers de plus de 4 Gio", () => {
    // Faux Uint8Array : allouer 4 Gio ralentirait trop les tests.
    const huge = Object.create(Uint8Array.prototype, {
      byteLength: { value: 2 ** 32 },
    });
    assert.throws(() => zip([{ path: "gros.bin", content: huge }]), /zip64/);
  });
});
