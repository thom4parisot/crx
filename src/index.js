import fs from "node:fs/promises";
import path from "node:path";
import crx2 from "./crx2.js";
import crx3 from "./crx3.js";
import { appId, publicKey } from "./keys.js";
import resolve from "./resolver.js";
import { zip } from "./zip.js";

/**
 * CRX2 is deprecated: Chrome refuses it since version 73.
 *
 * @typedef {2 | 3} CrxVersion
 */

/**
 * Content of manifest.json.
 *
 * @typedef {{ version: string, minimum_chrome_version?: string, [key: string]: unknown }} Manifest
 */

/**
 * Entry given by `glob()` with `withFileTypes: true`, like `fs.Dirent`.
 *
 * @typedef {object} FileEntry
 * @property {string} name
 * @property {string} parentPath
 * @property {() => boolean} isFile
 */

/**
 * File system the extension is read from, shaped like `node:fs/promises`
 * (e.g. `memfs.fs.promises`). Only `readFile()` and `glob()` are used.
 *
 * @typedef {object} FileSystem
 * @property {(path: string) => Promise<Uint8Array>} readFile
 * @property {(pattern: string, options: { cwd: string, withFileTypes: true, exclude: (entry: FileEntry) => boolean }) => AsyncIterable<FileEntry>} glob
 */

/**
 * @typedef {object} Options
 * @property {string | null} [appId]
 * @property {string | string[]} [rootDirectory] Extension directory, or list
 *   of files (including manifest.json).
 * @property {Buffer | null} [publicKey]
 * @property {Buffer | string | null} [privateKey] PEM encoded private key.
 * @property {string | null} [codebase] URL of the .crx file, used by
 *   `generateUpdateXML()`.
 * @property {string | null} [path]
 * @property {string} [src]
 * @property {string[]} [ignore] Patterns of files to leave out, defaults to
 *   `["*.crx"]`. A pattern without "/" matches at any depth.
 *   `*.pem`, `.git` and `node_modules` are always left out.
 * @property {CrxVersion | `${CrxVersion}`} [version] CRX format version:
 *   `ChromeExtension.CRX_V3` (default) or `ChromeExtension.CRX_V2`. Also
 *   accepted as a number or a string.
 * @property {number} [maxBuffer] Deprecated, has no effect.
 * @property {FileSystem} [fs] File system to read the extension from, shaped like
 *   `node:fs/promises` (the default).
 */

const DEFAULTS = {
  appId: null,
  rootDirectory: "",
  publicKey: null,
  privateKey: null,
  codebase: null,
  path: null,
  src: "**",
  ignore: ["*.crx"],
  fs,
};

/**
 * Files that are never packed, whatever the `ignore` option says.
 * Private keys must not leak into a published extension.
 */
const ALWAYS_IGNORED = ["*.pem", ".git", "node_modules"];

/** @type {Set<string>} */
const emittedWarnings = new Set();

/**
 * Emits a deprecation warning, once per process.
 *
 * @param {string} message
 * @param {string} code
 */
function deprecate(message, code) {
  if (!emittedWarnings.has(code)) {
    emittedWarnings.add(code);
    process.emitWarning(message, "DeprecationWarning", code);
  }
}

/**
 * A pattern without a slash matches a file or a directory name at any depth
 * (including the directory content). Other patterns are relative to the
 * extension root.
 *
 * @param {string} pattern
 * @returns {string[]}
 */
function toIgnorePatterns(pattern) {
  return pattern.includes("/") ? [pattern] : [`**/${pattern}`, `**/${pattern}/**`];
}

/**
 * Lists the files to pack, sorted, as paths relative to `cwd` with `/`
 * separators. Hidden files are left out.
 *
 * @param {FileSystem} fileSystem
 * @param {string} cwd
 * @param {string} src Glob pattern; without a slash, it matches at any depth.
 * @param {string[]} ignore
 * @returns {Promise<string[]>}
 */
async function listFiles(fileSystem, cwd, src, ignore) {
  const pattern = src.includes("/") ? src : `**/${src}`;
  const ignorePatterns = ALWAYS_IGNORED.concat(ignore).flatMap(toIgnorePatterns);

  /** @param {FileEntry} entry */
  const relative = (entry) =>
    path.relative(cwd, path.join(entry.parentPath, entry.name)).split(path.sep).join("/");

  /** @type {string[]} */
  const files = [];
  const entries = fileSystem.glob(pattern, {
    cwd,
    withFileTypes: true,
    exclude: (entry) => ignorePatterns.some((p) => path.posix.matchesGlob(relative(entry), p)),
  });
  for await (const entry of entries) {
    if (entry.isFile()) {
      files.push(relative(entry));
    }
  }
  return files.sort();
}

class ChromeExtension {
  /**
   * CRX2 format. Deprecated: Chrome refuses it since version 73.
   *
   * @type {2}
   */
  static CRX_V2 = 2;

  /**
   * CRX3 format, the default.
   *
   * @type {3}
   */
  static CRX_V3 = 3;

  /**
   * @param {Options} [attrs]
   */
  constructor(attrs) {
    /** @type {string | null} */
    this.appId = DEFAULTS.appId;
    /** @type {string | string[]} */
    this.rootDirectory = DEFAULTS.rootDirectory;
    /** @type {Buffer | null} */
    this.publicKey = DEFAULTS.publicKey;
    /** @type {Buffer | string | null} */
    this.privateKey = DEFAULTS.privateKey;
    /** @type {string | null} */
    this.codebase = DEFAULTS.codebase;
    /** @type {string | null} */
    this.path = DEFAULTS.path;
    /** @type {string} */
    this.src = DEFAULTS.src;
    /** @type {string[]} */
    this.ignore = DEFAULTS.ignore;
    /** @type {CrxVersion} */
    this.version = /** @type {CrxVersion} */ (ChromeExtension.CRX_V3);
    /** @type {number | undefined} */
    this.maxBuffer = undefined;
    /** @type {FileSystem} */
    this.fs = DEFAULTS.fs;
    /** @type {Manifest} */
    this.manifest = /** @type {Manifest} */ ({});

    Object.assign(this, attrs);

    // Accepts "2" or "3" as well (e.g. from a config file or an environment variable).
    this.version = /** @type {CrxVersion} */ (Number(this.version));

    if (this.version === ChromeExtension.CRX_V2) {
      deprecate(
        "CRX2 is deprecated: Chrome refuses CRX2 packages since version 73. Use version 3.",
        "CRX_DEP_CRX2",
      );
    }

    if (this.maxBuffer !== undefined) {
      deprecate("The maxBuffer option is deprecated and has no effect.", "CRX_DEP_MAXBUFFER");
    }

    /** @type {boolean} */
    this.loaded = false;
  }

  /**
   * Packs the content of the extension in a crx file.
   *
   * @param {Buffer} [contentsBuffer] Zip content, defaults to `loadContents()`.
   * @returns {Promise<Buffer>}
   * @example
   *
   * crx.pack().then(function(crxContent){
   *  // do something with the crxContent binary data
   * });
   */
  async pack(contentsBuffer) {
    if (!this.loaded) {
      await this.load();
    }

    const [publicKey, contents] = await Promise.all([
      this.generatePublicKey(),
      contentsBuffer || this.loadContents(),
    ]);

    this.publicKey = publicKey;

    const privateKey = /** @type {Buffer | string} */ (this.privateKey);
    if (this.version === ChromeExtension.CRX_V2) {
      return crx2(privateKey, publicKey, contents);
    }

    return crx3(privateKey, publicKey, contents);
  }

  /**
   * Loads the extension manifest, from a directory or a list of files.
   *
   * @param {string | string[]} [pathOrFiles]
   * @returns {Promise<this>}
   */
  async load(pathOrFiles) {
    for (const method of /** @type {const} */ (["readFile", "glob"])) {
      if (typeof this.fs?.[method] !== "function") {
        throw new TypeError(`The fs option has no ${method}() function.`);
      }
    }

    const metadata = await resolve(pathOrFiles || this.rootDirectory);

    this.path = metadata.path;
    this.src = metadata.src;
    const manifest = await this.fs.readFile(path.join(metadata.path, "manifest.json"));
    this.manifest = JSON.parse(new TextDecoder().decode(manifest));
    this.loaded = true;

    return this;
  }

  /**
   * Generates the public key from `privateKey`.
   * DER (default) resolves to a Buffer, PEM resolves to a string.
   *
   * BC BREAK `this.publicKey` is not stored anymore (since 1.0.0)
   *
   * @overload
   * @param {"der"} [format]
   * @returns {Promise<Buffer>}
   */
  /**
   * @overload
   * @param {"pem"} format
   * @returns {Promise<string>}
   */
  /**
   * @param {"der" | "pem"} [format="der"] DER (Buffer) or PEM (string, SPKI
   *   public key).
   * @returns {Promise<Buffer | string>}
   * @example
   *
   * crx.generatePublicKey().then(function(publicKey){
   *   // publicKey.toString("base64") is the `key` value of manifest.json
   * });
   */
  async generatePublicKey(format = "der") {
    if (!this.privateKey) {
      throw new Error(
        "Impossible to generate a public key: privateKey option has not been defined or is empty.",
      );
    }

    // No trailing newline in PEM, as in crx 5.x.
    return format === "pem"
      ? publicKey(this.privateKey, { format: "pem" }).trimEnd()
      : publicKey(this.privateKey, { format: "der" });
  }

  /**
   * Zips the extension files. `load()` must have been called first.
   *
   * BC BREAK `this.contents` is not stored anymore (since 1.0.0)
   *
   * @returns {Promise<Buffer>}
   */
  async loadContents() {
    if (!this.loaded) {
      throw new Error("crx.load needs to be called first in order to prepare the workspace.");
    }

    const cwd = /** @type {string} */ (this.path);
    const files = await listFiles(this.fs, cwd, this.src, this.ignore);
    const entries = await Promise.all(
      files.map(async (file) => ({
        path: file,
        content: await this.fs.readFile(path.join(cwd, file)),
      })),
    );

    return zip(entries);
  }

  /**
   * Generates the extension ID from a public key (DER), a private key (PEM)
   * or a path. Without argument, uses `publicKey`, then `privateKey`.
   *
   * BC BREAK `this.appId` is not stored anymore (since 1.0.0)
   *
   * @param {Buffer | string} [keyOrPath] a public key (DER), a private key
   *   (PEM) or a path
   * @returns {string}
   */
  generateAppId(keyOrPath) {
    const key = keyOrPath || this.publicKey || this.privateKey;

    if (typeof key !== "string" && !(key instanceof Uint8Array)) {
      throw new Error("Public key is neither set, nor given");
    }

    return appId(key);
  }

  /**
   * Generates the update.xml file content. Requires `codebase`.
   *
   * If manifest does not include `minimum_chrome_version`, defaults to:
   * - '29.0.0' for CRX2, which is earliest extensions API available
   * - '64.0.3242' for CRX3, which is when Chrome extension packager switched to CRX3
   *
   * BC BREAK `this.updateXML` is not stored anymore (since 1.0.0)
   *
   * @see
   *   [Chrome Extensions APIs]{@link https://developer.chrome.com/extensions/api_index}
   * @see
   *   [Chrome versions]{@link https://en.wikipedia.org/wiki/Google_Chrome_version_history}
   * @see
   *   [Chromium switches to CRX3]{@link https://chromium.googlesource.com/chromium/src.git/+/b8bc9f99ef4ad6223dfdcafd924051561c05ac75}
   * @returns {Buffer}
   */
  generateUpdateXML() {
    if (!this.codebase) {
      throw new Error("No URL provided for update.xml.");
    }

    const browserVersion =
      this.manifest.minimum_chrome_version ||
      (this.version < 3 && "29.0.0") || // Earliest version with extensions API
      "64.0.3242"; // Chrome started generating CRX3 packages

    return Buffer.from(`<?xml version='1.0' encoding='UTF-8'?>
<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>
  <app appid='${this.appId || this.generateAppId()}'>
    <updatecheck codebase='${this.codebase}' version='${this.manifest.version}' prodversionmin='${browserVersion}' />
  </app>
</gupdate>`);
  }
}

export default ChromeExtension;
// `require("crx")` returns the class, as in crx 5.x.
export { ChromeExtension as "module.exports" };
