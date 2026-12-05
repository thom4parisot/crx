import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, copyFile, mkdir, readFile, readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpDir, zipEntries } from "./helpers.js";

const here = dirname(fileURLToPath(import.meta.url));
const CLI = join(here, "..", "src", "cli.js");
const EXTENSION = join(here, "myFirstExtension");
const KEY = join(here, "key.pem");

/**
 * @typedef {object} Result
 * @property {number} code
 * @property {Buffer} stdout
 * @property {string} stderr
 */

/**
 * Runs the CLI.
 *
 * @param {string[]} args
 * @param {string} [cwd]
 * @returns {Promise<Result>}
 */
async function crx(args, cwd) {
  cwd ??= await tmpDir("crx-cli-");
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [CLI, ...args],
      { cwd, encoding: "buffer" },
      (err, stdout, stderr) => {
        resolve({
          code: err ? Number(err.code) : 0,
          stdout,
          stderr: stderr.toString(),
        });
      },
    );
  });
}

/**
 * One line on stderr, no stack trace, exit code 1.
 *
 * @param {Result} result
 * @param {RegExp} pattern
 */
function assertCleanError(result, pattern) {
  assert.deepEqual(
    {
      code: result.code,
      message: pattern.test(result.stderr),
      stack: /\n\s+at /.test(result.stderr),
    },
    { code: 1, message: true, stack: false },
    `clean error: ${result.stderr.trim()}`,
  );
}

describe("cli", () => {
  it("prints the version and the help", async () => {
    const pkg = JSON.parse(await readFile(join(here, "..", "package.json"), "utf8"));
    for (const flag of ["-V", "--version"]) {
      assert.equal((await crx([flag])).stdout.toString(), `${pkg.version}\n`);
    }
    for (const args of [[], ["-h"], ["--help"]]) {
      assert.match((await crx(args)).stdout.toString(), /^Usage: crx/);
    }
  });

  it("rejects unknown commands and options", async () => {
    assertCleanError(await crx(["nope"]), /^crx: unknown command 'nope'/);
    assertCleanError(await crx(["pack", "--nope"]), /^crx: Unknown option '--nope'/);
  });

  it("keygen", async () => {
    const dir = await tmpDir("crx-cli-");
    const keyPath = join(dir, "key.pem");

    let result = await crx(["keygen", dir]);
    assert.equal(result.code, 0);
    assert.match(await readFile(keyPath, "utf8"), /BEGIN PRIVATE KEY/, "pkcs8 key");

    assertCleanError(await crx(["keygen", dir]), /^crx: key\.pem already exists/);

    result = await crx(["keygen", dir, "--force", "--crx-version", "2"]);
    assert.equal(result.code, 0);
    assert.match(await readFile(keyPath, "utf8"), /BEGIN RSA PRIVATE KEY/, "pkcs1 key");

    // Without directory: uses the current working directory.
    assertCleanError(await crx(["keygen"], dir), /^crx: key\.pem already exists/);
  });

  it("packs to a file, stdout and the default file name", async () => {
    const dir = await tmpDir("crx-cli-");
    const output = join(dir, "out.crx");

    let result = await crx(["pack", EXTENSION, "-p", KEY, "-o", output]);
    assert.equal(result.code, 0);
    assert.equal((await readFile(output)).subarray(0, 4).toString(), "Cr24");

    result = await crx(["pack", EXTENSION, "-p", KEY, "--stdout"]);
    assert.equal(result.code, 0);
    assert.deepEqual(result.stdout, await readFile(output), "--stdout matches the -o output");

    result = await crx(["pack", EXTENSION, "-p", KEY], dir);
    assert.equal(result.code, 0);
    assert.equal(result.stdout.length, 0, "nothing written on stdout");
    await assert.doesNotReject(
      access(join(dir, `${basename(dir)}.crx`)),
      "<cwd name>.crx is created",
    );
  });

  it("packs without directory nor key", async () => {
    const dir = await tmpDir("crx-cli-");
    const ext = join(dir, "ext");

    await mkdir(ext);
    for (const file of (await readdir(EXTENSION)).filter((f) => f !== "key.pem")) {
      await copyFile(join(EXTENSION, file), join(ext, file));
    }

    const result = await crx(["pack", "-o", join(dir, "out.crx"), "-c", "2"], ext);
    assert.equal(result.code, 0);
    assert.match(result.stderr, /Created new private key/);
    assert.match(await readFile(join(dir, "key.pem"), "utf8"), /BEGIN RSA PRIVATE KEY/);
    assert.equal((await readFile(join(dir, "out.crx")))[4], 2, "CRX2 package");
  });

  it("packs with --zip-output", async () => {
    const output = join(await tmpDir("crx-cli-"), "out.zip");
    const result = await crx(["pack", EXTENSION, "-p", KEY, "--zip-output", output]);
    assert.equal(result.code, 0);
    assert.deepEqual(zipEntries(await readFile(output)), ["icon.png", "manifest.json"]);
  });

  it("accepts the deprecated --max-buffer option", async () => {
    const output = join(await tmpDir("crx-cli-"), "out.crx");
    const result = await crx(["pack", EXTENSION, "-p", KEY, "-b", "1000", "-o", output]);
    assert.equal(result.code, 0);
    assert.match(result.stderr, /CRX_DEP_MAXBUFFER/);
  });

  it("reports pack errors", async () => {
    assertCleanError(
      await crx(["pack", EXTENSION, "-p", KEY, "-o", "out.zip"]),
      /^crx: -o file is expected to have a `\.crx` suffix/,
    );
    assertCleanError(
      await crx(["pack", EXTENSION, "-p", KEY, "--zip-output", "out.crx"]),
      /^crx: --zip-output file is expected to have a `\.zip` suffix/,
    );
    assertCleanError(
      await crx(["pack", join(here, "does-not-exist"), "-p", KEY, "-o", "out.crx"]),
      /^crx: ENOENT.*manifest\.json/,
    );
    // A directory instead of a key file.
    assertCleanError(await crx(["pack", EXTENSION, "-p", here, "-o", "out.crx"]), /^crx: EISDIR/);
  });
});
