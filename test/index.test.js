import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ChromeExtension from "../src/index.js";
import crx2 from "../src/crx2.js";
import crx3 from "../src/crx3.js";
import { tmpDir, zipEntries } from "./helpers.js";

const here = dirname(fileURLToPath(import.meta.url));
const privateKey = await readFile(join(here, "key.pem"));
const expectation = (/** @type {string} */ name) =>
  readFile(join(here, "expectations", name), "utf8");
const ID = "eoilidhiokfphdhpmhoaengdkehanjif";

/**
 * @param {import("../src/index.js").Options} [opts]
 */
function newCrx(opts) {
  return new ChromeExtension({
    privateKey,
    path: "/tmp",
    codebase: "http://localhost:8000/myFirstExtension.crx",
    rootDirectory: join(here, "myFirstExtension"),
    ...opts,
  });
}

// Runs first: warnings are emitted once per process.
it("emits each deprecation warning once", async () => {
  /** @type {(string | undefined)[]} */
  const warnings = [];
  /** @param {Error & { code?: string }} w */
  const onWarning = (w) => warnings.push(w.code);
  process.on("warning", onWarning);

  new ChromeExtension({ version: 2 });
  new ChromeExtension({ version: 2 });
  new ChromeExtension({ maxBuffer: 1000 });
  new ChromeExtension({ maxBuffer: undefined, version: 3 });

  // Warnings are emitted on next tick.
  await new Promise((done) => setImmediate(done));
  process.removeListener("warning", onWarning);
  assert.deepEqual(warnings, ["CRX_DEP_CRX2", "CRX_DEP_MAXBUFFER"]);
});

it("can be loaded with require(), as in crx 5.x", () => {
  const require = createRequire(import.meta.url);
  assert.equal(require("../src/index.js"), ChromeExtension);
});

it("ChromeExtension", () => {
  // @ts-expect-error: a class needs `new`.
  assert.throws(() => ChromeExtension({}));
  assert.ok(newCrx());
  assert.equal(newCrx({ version: "2" }).version, 2, "version given as a string");
});

it("exposes the CRX format versions as static constants", () => {
  assert.equal(ChromeExtension.CRX_V2, 2);
  assert.equal(ChromeExtension.CRX_V3, 3);
  assert.equal(new ChromeExtension().version, ChromeExtension.CRX_V3, "CRX3 by default");
  assert.equal(newCrx({ version: ChromeExtension.CRX_V2 }).version, 2);
});

describe("load()", () => {
  it("loads the root directory", async () => {
    const crx = await newCrx().load();
    assert.equal(crx.loaded, true);
    assert.equal(crx.manifest.version, "1.0");
  });

  it("loads a relative and an absolute path", async () => {
    assert.ok(await newCrx().load("./test/myFirstExtension"));
    assert.ok(await newCrx().load(join(here, "myFirstExtension")));
  });

  it("loads a list of files", async () => {
    const crx = await newCrx().load([
      "test/myFirstExtension/manifest.json",
      "test/myFirstExtension/icon.png",
    ]);
    assert.deepEqual(zipEntries(await crx.loadContents()), ["icon.png", "manifest.json"]);
  });

  it("loads a list of files in sub-directories", async () => {
    const root = await tmpDir("crx-list-");
    await mkdir(join(root, "sub"));
    await writeFile(join(root, "manifest.json"), JSON.stringify({ version: "1.0" }));
    await writeFile(join(root, "sub", "a.js"), "a");
    await writeFile(join(root, "sub", "b.js"), "b");

    const crx = await newCrx().load([join(root, "manifest.json"), join(root, "sub", "a.js")]);
    assert.deepEqual(zipEntries(await crx.loadContents()), ["manifest.json", "sub/a.js"]);
  });

  it("rejects a list without manifest.json", async () => {
    await assert.rejects(newCrx().load(["test/myFirstExtension/icon.png"]), /manifest file/);
  });

  it("rejects anything else", async () => {
    await assert.rejects(
      newCrx().load(/** @type {any} */ (Buffer.from(""))),
      /none of a folder location/,
    );
  });

  it("rejects a directory without manifest.json", async () => {
    await assert.rejects(newCrx().load(here + "/does-not-exist"), /manifest\.json/);
  });
});

describe("loadContents()", () => {
  it("needs load() first", async () => {
    await assert.rejects(newCrx().loadContents(), /crx\.load needs to be called first/);
  });

  it("zips the extension files, keys left out", async () => {
    const crx = await newCrx().load();
    const contents = await crx.loadContents();
    assert.ok(contents instanceof Buffer);
    assert.deepEqual(zipEntries(contents), ["icon.png", "manifest.json"]);
  });

  it("is reproducible", async () => {
    const crx = await newCrx().load();
    assert.deepEqual(await crx.loadContents(), await crx.loadContents());
  });
});

/**
 * In-memory file system, shaped like `node:fs/promises` (readFile and glob only).
 *
 * @param {Record<string, string>} files Contents by absolute path.
 * @returns {import("../src/index.js").FileSystem}
 */
function memoryFs(files) {
  const contents = new Map(
    Object.entries(files).map(([file, content]) => [resolve(file), Buffer.from(content)]),
  );
  return {
    async readFile(file) {
      const content = contents.get(resolve(file));
      if (!content) {
        throw Object.assign(new Error(`ENOENT: ${file}`), { code: "ENOENT" });
      }
      return content;
    },
    async *glob(pattern, { cwd, exclude }) {
      for (const file of contents.keys()) {
        const entry = { name: basename(file), parentPath: dirname(file), isFile: () => true };
        const rel = relative(cwd, file).split(sep).join("/");
        if (!rel.startsWith("..") && posix.matchesGlob(rel, pattern) && !exclude(entry)) {
          yield entry;
        }
      }
    },
  };
}

describe("fs option", () => {
  const root = resolve("/virtual/extension");
  const fs = memoryFs({
    [join(root, "manifest.json")]: JSON.stringify({ version: "1.2.3" }),
    [join(root, "js", "background.js")]: "console.log('memory');",
    [join(root, "key.pem")]: "secret",
    [join(root, "..", "elsewhere.js")]: "out of the extension",
  });

  it("reads the extension from the given file system", async () => {
    const crx = await newCrx({ rootDirectory: root, fs }).load();
    assert.equal(crx.manifest.version, "1.2.3");
    assert.deepEqual(zipEntries(await crx.loadContents()), ["js/background.js", "manifest.json"]);
  });

  it("packs from the given file system", async () => {
    const crxBuffer = await newCrx({ rootDirectory: root, fs }).pack();
    assert.equal(crxBuffer.subarray(0, 4).toString(), "Cr24");
  });

  it("rejects a file system without readFile() or glob()", async () => {
    const { readFile, glob } = fs;
    await assert.rejects(newCrx({ fs: /** @type {any} */ ({ glob }) }).load(), /readFile\(\)/);
    await assert.rejects(newCrx({ fs: /** @type {any} */ ({ readFile }) }).load(), /glob\(\)/);
    await assert.rejects(newCrx({ fs: /** @type {any} */ (undefined) }).load(), /readFile\(\)/);
  });
});

describe("ignore option", () => {
  // Nested files that must be left out by default.
  /** @type {string} */
  let root;

  before(async () => {
    root = await tmpDir("crx-ignore-");
    for (const file of [
      "manifest.json",
      "a.crx",
      "key.pem",
      ".hidden",
      "sub/ok.js",
      "sub/key.pem",
      "sub/b.crx",
      "sub/.git/HEAD",
      "node_modules/foo/index.js",
      "sub/node_modules/bar/index.js",
      "lib/vendor/x.js",
    ]) {
      const filePath = join(root, file);
      await mkdir(dirname(filePath), { recursive: true });
      await writeFile(
        filePath,
        file === "manifest.json" ? JSON.stringify({ version: "1.0" }) : "x",
      );
    }
  });

  it("leaves out keys, .git, node_modules and .crx by default", async () => {
    const crx = await newCrx({ rootDirectory: root }).load();
    assert.deepEqual(zipEntries(await crx.loadContents()), [
      "lib/vendor/x.js",
      "manifest.json",
      "sub/ok.js",
    ]);
  });

  it("accepts a custom list, keys, .git and node_modules still left out", async () => {
    const crx = await newCrx({ rootDirectory: root, ignore: ["lib/vendor/**"] }).load();
    assert.deepEqual(zipEntries(await crx.loadContents()), [
      "a.crx",
      "manifest.json",
      "sub/b.crx",
      "sub/ok.js",
    ]);
  });
});

describe("generateUpdateXML()", () => {
  it("needs a codebase", () => {
    assert.throws(() => new ChromeExtension({}).generateUpdateXML(), /No URL provided/);
  });

  it("uses minimum_chrome_version", async () => {
    const crx = await newCrx().load();
    crx.manifest.minimum_chrome_version = "99.99.99-crxtest";
    assert.equal(crx.generateUpdateXML().toString(), await expectation("updateProdVersionMin.xml"));
  });

  it("uses appId when set", async () => {
    const crx = await newCrx({ appId: "custom" }).load();
    assert.match(crx.generateUpdateXML().toString(), /appid='custom'/);
  });
});

describe("generatePublicKey()", () => {
  it("needs a private key", async () => {
    await assert.rejects(
      newCrx({ privateKey: null }).generatePublicKey(),
      /privateKey option has not been defined/,
    );
  });

  it("resolves to DER by default, or PEM", async () => {
    assert.equal((await newCrx().generatePublicKey()).length, 162);
    assert.equal(
      await newCrx().generatePublicKey("pem"),
      (await expectation("public-key.pem")).trim(),
    );
  });
});

describe("generateAppId()", () => {
  it("needs a key or a path", () => {
    assert.throws(() => newCrx({ privateKey: null }).generateAppId(), /neither set, nor given/);
  });

  it("uses a private key, given or set", () => {
    const crx = newCrx();
    assert.equal(crx.generateAppId(privateKey), ID);
    assert.equal(crx.generateAppId(privateKey.toString()), ID);
    assert.equal(crx.generateAppId(), ID);
  });

  it("uses a public key, given or set", async () => {
    const crx = newCrx();
    const publicKey = await crx.generatePublicKey();
    assert.equal(crx.generateAppId(publicKey), ID);
    assert.equal(newCrx({ privateKey: null, publicKey }).generateAppId(), ID);
  });

  it("uses a path", { skip: process.platform === "win32" && "POSIX only" }, () => {
    assert.equal(
      newCrx().generateAppId("/usr/local/extension"),
      "ioglhmppkolgcgoonkfdbjkcedfjhbcd",
    );
  });
});

// Packages of crx 5.x for the same input: the formats did not change.
describe("package formats, byte for byte against crx 5.x", async () => {
  const publicKey = Buffer.from(
    (await expectation("public-key.pem")).replace(/-----[^-]+-----|\s/g, ""),
    "base64",
  );
  const contents = Buffer.from("PK fixed contents for regression tests\n".repeat(10));
  const sha256 = (/** @type {Buffer} */ b) => createHash("sha256").update(b).digest("hex");

  it("CRX2", () => {
    const crx = crx2(privateKey, publicKey, contents);
    assert.equal(crx.length, 696);
    assert.equal(sha256(crx), "0e5614b732977bf97cd19f0b5f701cf34f48c6154c5014991c67b6ebb11f0fc4");
  });

  it("CRX3", () => {
    const crx = crx3(privateKey, publicKey, contents);
    assert.equal(crx.length, 723);
    assert.equal(sha256(crx), "937da3c08ef46a185f1b368d296b6824f1493befbe3d9826f321cc37f8afbb89");
  });
});

for (const version of /** @type {const} */ ([2, 3])) {
  describe(`v${version}: pack()`, () => {
    it("packs the extension and generates update.xml", async () => {
      const crx = newCrx({ version });
      const crxBuffer = await crx.pack();
      assert.equal(crxBuffer.subarray(0, 4).toString(), "Cr24", "magic number");
      assert.equal(crxBuffer[4], version, "format version");
      assert.equal(
        crx.generateUpdateXML().toString(),
        await expectation(`updateCRX${version}.xml`),
      );
    });

    it("packs a given zip", async () => {
      const crx = await newCrx({ version }).load();
      const contents = await crx.loadContents();
      assert.deepEqual(await crx.pack(contents), await newCrx({ version }).pack());
    });
  });
}
