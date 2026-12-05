import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { zip } from "../src/zip.js";
import { readZip, tmpDir } from "./helpers.js";

/**
 * Runs `unzip -t` on the archive, when the command exists.
 *
 * @param {Buffer} buf
 * @returns {Promise<string | null>} unzip output, or null when unzip is missing
 */
async function unzipTest(buf) {
  const dir = await tmpDir("crx-zip-");
  try {
    const file = join(dir, "test.zip");
    await writeFile(file, buf);
    return execFileSync("unzip", ["-t", file], { encoding: "utf8" });
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") {
      return null;
    }
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const text = (/** @type {string} */ s) => new TextEncoder().encode(s);

const sample = [
  { path: "manifest.json", content: text(JSON.stringify({ name: "test", version: "1.0" })) },
  { path: "empty.txt", content: new Uint8Array(0) },
  { path: "js/lib/background.js", content: text("console.log('ok');\n".repeat(200)) },
  { path: "images/été/café ☕.png", content: text("non ASCII") },
  { path: "random.bin", content: randomBytes(4096) },
];

describe("zip()", () => {
  it("creates an archive with the same contents", () => {
    const entries = readZip(zip(sample));
    assert.deepEqual(
      entries.map((e) => [e.path, e.content]),
      sample.map((e) => [e.path, Buffer.from(e.content)]),
    );
  });

  it("passes unzip -t when unzip is available", async (t) => {
    const output = await unzipTest(zip(sample));
    if (output === null) {
      t.skip("unzip is missing");
      return;
    }
    assert.match(output, /No errors detected/);
  });

  it("flags names as UTF-8 (bit 11)", () => {
    for (const entry of readZip(zip(sample))) {
      assert.equal(entry.flags & 0x0800, 0x0800);
    }
  });

  it("deflates what compresses and stores the rest", () => {
    const byPath = new Map(readZip(zip(sample)).map((e) => [e.path, e]));
    assert.equal(byPath.get("js/lib/background.js")?.method, 8);
    assert.equal(byPath.get("random.bin")?.method, 0);
    assert.equal(byPath.get("empty.txt")?.method, 0);
  });

  it("is reproducible", () => {
    assert.deepEqual(zip(sample), zip(sample));
  });

  it("dates entries 1980-01-01 by default and accepts mtime", () => {
    const [byDefault] = readZip(zip([sample[0]]));
    assert.equal(byDefault.date, (1 << 5) | 1);
    assert.equal(byDefault.time, 0);

    const mtime = new Date(Date.UTC(2024, 5, 15, 13, 45, 31));
    const [dated] = readZip(zip([sample[0]], { mtime }));
    assert.equal(dated.date, (44 << 9) | (6 << 5) | 15);
    assert.equal(dated.time, (13 << 11) | (45 << 5) | 15);
  });

  it("normalizes paths", () => {
    const entries = readZip(
      zip([
        { path: "folder\\file.js", content: text("a") },
        { path: "./a//b/./c.js", content: text("b") },
        { path: "/absolute.js", content: text("c") },
      ]),
    );
    assert.deepEqual(
      entries.map((e) => e.path),
      ["folder/file.js", "a/b/c.js", "absolute.js"],
    );
  });

  it("creates a valid empty archive", () => {
    const buf = zip([]);
    assert.equal(buf.length, 22);
    assert.deepEqual(readZip(buf), []);
  });

  it("rejects invalid entries", () => {
    assert.throws(() => zip([{ path: "../out", content: text("x") }]), /escapes the archive/);
    assert.throws(() => zip([{ path: "./", content: text("x") }]), /Empty path/);
    assert.throws(() => zip([/** @type {any} */ ({ content: text("x") })]), TypeError);
    assert.throws(
      () =>
        zip([
          { path: "a", content: text("x") },
          { path: "./a", content: text("y") },
        ]),
      /Duplicate path/,
    );
    assert.throws(() => zip([{ path: "a", content: /** @type {any} */ ("text") }]), TypeError);
    assert.throws(() => zip([sample[0]], { mtime: new Date(Date.UTC(1979, 11, 31)) }), RangeError);
    assert.throws(() => zip([sample[0]], { mtime: new Date(Date.UTC(2108, 0, 1)) }), RangeError);
    assert.throws(() => zip([sample[0]], { mtime: new Date(NaN) }), TypeError);
    assert.throws(() => zip([sample[0]], { mtime: /** @type {any} */ ("2024") }), TypeError);
  });

  it("rejects paths over 65,535 bytes", () => {
    assert.throws(() => zip([{ path: "a".repeat(65536), content: text("x") }]), /too long/);
  });

  it("rejects files over 4 GiB", () => {
    // Fake Uint8Array: allocating 4 GiB would slow tests down too much.
    const huge = Object.create(Uint8Array.prototype, {
      byteLength: { value: 2 ** 32 },
    });
    assert.throws(() => zip([{ path: "big.bin", content: huge }]), /zip64/);
  });

  it("rejects more than 65,535 files", () => {
    const empty = new Uint8Array(0);
    const entries = Array.from({ length: 65536 }, (_, i) => ({ path: `f${i}`, content: empty }));
    assert.throws(() => zip(entries), /zip64/);
  });
});
