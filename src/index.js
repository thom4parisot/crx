"use strict";

var path = require("path");
var join = path.join;
var crypto = require("crypto");
var RSA = require("node-rsa");
var archiver = require("archiver");
var resolve = require("./resolver.js");
var crx2 = require("./crx2.js");
var crx3 = require("./crx3.js");

const DEFAULTS = {
  appId: null,
  rootDirectory: "",
  publicKey: null,
  privateKey: null,
  codebase: null,
  path: null,
  src: "**",
  ignore: ["*.crx"],
  version: 3,
};

var emittedWarnings = {};

/**
 * Emits a deprecation warning, once per process.
 *
 * @param {string} message
 * @param {string} code
 */
function deprecate (message, code) {
  if (!emittedWarnings[code]) {
    emittedWarnings[code] = true;
    process.emitWarning(message, "DeprecationWarning", code);
  }
}

/**
 * Files that are never packed, whatever the `ignore` option says.
 * Private keys must not leak into a published extension.
 */
const ALWAYS_IGNORED = ["*.pem", ".git", "node_modules"];

/**
 * A pattern without a slash matches a file or a directory name
 * at any depth (including the directory content).
 * Other patterns are relative to the extension root.
 *
 * @param {string[]} patterns
 * @param {string} pattern
 * @returns {string[]}
 */
function toIgnorePatterns (patterns, pattern) {
  if (pattern.indexOf("/") === -1) {
    return patterns.concat("**/" + pattern, "**/" + pattern + "/**");
  }

  return patterns.concat(pattern);
}

/**
 * @param {Buffer|string} key
 * @returns {boolean} true if `key` is a PEM encoded private key
 */
function isPrivateKey (key) {
  return (typeof key === "string" || key instanceof Buffer)
    && /-----BEGIN (RSA )?PRIVATE KEY-----/.test(key.toString());
}

/**
 * @param {Buffer|string} privateKey PEM encoded private key
 * @param {"der"|"pem"} [format="der"]
 * @returns {Buffer|string}
 */
function publicKeyFrom (privateKey, format) {
  var key = new RSA(privateKey);

  return key.exportKey(format === "pem" ? "pkcs8-public-pem" : "pkcs8-public-der");
}

class ChromeExtension {
  constructor(attrs) {
    // Setup defaults
    Object.assign(this, DEFAULTS, attrs);

    // accepts "2" or "3" as well (e.g. from a config file or an env variable)
    this.version = Number(this.version);

    if (this.version === 2) {
      deprecate(
        "CRX2 is deprecated: Chrome refuses CRX2 packages since version 73. Use version 3.",
        "CRX_DEP_CRX2"
      );
    }

    if (this.maxBuffer !== undefined) {
      deprecate("The maxBuffer option is deprecated and has no effect.", "CRX_DEP_MAXBUFFER");
    }

    this.loaded = false;
  }

  /**
   * Packs the content of the extension in a crx file.
   *
   * @param {Buffer=} contentsBuffer
   * @returns {Promise}
   * @example
   *
   * crx.pack().then(function(crxContent){
   *  // do something with the crxContent binary data
   * });
   *
   */
  pack (contentsBuffer) {
    if (!this.loaded) {
      return this.load().then(this.pack.bind(this, contentsBuffer));
    }

    var selfie = this;
    var packP = [
      this.generatePublicKey(),
      contentsBuffer || selfie.loadContents()
    ];

    return Promise.all(packP).then(function(outputs) {
      var publicKey = outputs[0];
      var contents = outputs[1];

      selfie.publicKey = publicKey;

      if (selfie.version === 2) {
        return crx2(selfie.privateKey, publicKey, contents);
      }

      return crx3(selfie.privateKey, publicKey, contents);
    });
  }

  /**
   * Loads extension manifest and copies its content to a workable path.
   *
   * @param {string=} path
   * @returns {Promise}
   */
  load (path) {
    var selfie = this;

    return resolve(path || selfie.rootDirectory).then(function(metadata) {
      selfie.path = metadata.path;
      selfie.src = metadata.src;

      var manifestPath = join(selfie.path, "manifest.json");
      delete require.cache[manifestPath];

      selfie.manifest = require(manifestPath);
      selfie.loaded = true;

      return selfie;
    });
  }

  /**
   * Generates a public key.
   *
   * BC BREAK `this.publicKey` is not stored anymore (since 1.0.0)
   * BC BREAK callback parameter has been removed in favor to the promise interface.
   *
   * @param {"der"|"pem"} [format="der"] DER (Buffer) or PEM (string, SPKI/PKCS#8 public key)
   * @returns {Promise} Resolves to a {Buffer} (DER) or a {string} (PEM) containing the public key
   * @example
   *
   * crx.generatePublicKey().then(function(publicKey){
   *   // do something with publicKey
   *   // publicKey.toString("base64") is the `key` value of manifest.json
   * });
   */
  generatePublicKey (format) {
    var privateKey = this.privateKey;

    return new Promise(function(resolve, reject) {
      if (!privateKey) {
        return reject(new Error(
          "Impossible to generate a public key: privateKey option has not been defined or is empty."
        ));
      }

      resolve(publicKeyFrom(privateKey, format));
    });
  }

  /**
   *
   * BC BREAK `this.contents` is not stored anymore (since 1.0.0)
   *
   * @returns {Promise}
   */
  loadContents () {
    var selfie = this;

    return new Promise(function(resolve, reject) {
      var archive = archiver("zip", { zlib: { level: 9 }});
      var chunks = [];

      if (!selfie.loaded) {
        throw new Error(
          "crx.load needs to be called first in order to prepare the workspace."
        );
      }

      archive.on("error", reject);

      /*
        TODO: Remove in v4.
        It will be better to resolve an archive object
        rather than fitting everything in memory.

        @see https://github.com/oncletom/crx/issues/61
      */
      archive.on("data", function(buf) {
        chunks.push(buf);
      });

      archive.on("finish", function() {
        resolve(Buffer.concat(chunks));
      });

      archive
        .glob(selfie.src, {
          cwd: selfie.path,
          matchBase: true,
          ignore: ALWAYS_IGNORED.concat(selfie.ignore).reduce(toIgnorePatterns, [])
        })
        .finalize();
    });
  }

  /**
   * Generates an appId from a public key, a private key (PEM) or a path.
   * Without argument, uses `publicKey`, then `privateKey`; throws if none is set.
   *
   * BC BREAK `this.appId` is not stored anymore (since 1.0.0)
   * BC BREAK introduced `publicKey` parameter as it is not stored any more since 2.0.0
   *
   * @param {Buffer|string} [keyOrPath] a public key (DER), a private key (PEM) or a path
   * @returns {string}
   */
  generateAppId (keyOrPath) {
    keyOrPath = keyOrPath || this.publicKey || this.privateKey;

    if (isPrivateKey(keyOrPath)) {
      keyOrPath = publicKeyFrom(keyOrPath);
    }

    if (typeof keyOrPath !== "string" && !(keyOrPath instanceof Buffer)) {
      throw new Error("Public key is neither set, nor given");
    }

    // Handling Windows Path
    // Possibly to be moved in a different method
    if (typeof keyOrPath === "string") {
      var charCode = keyOrPath.charCodeAt(0);

      // 65 (A) < charCode < 122 (z)
      if (charCode >= 65 && charCode <= 122 && keyOrPath[1] === ":") {
        keyOrPath = keyOrPath[0].toUpperCase() + keyOrPath.slice(1);

        keyOrPath = Buffer.from(keyOrPath, "utf-16le");
      }
    }

    return crypto
      .createHash("sha256")
      .update(keyOrPath)
      .digest()
      .toString("hex")
      .split("")
      .map(x => (parseInt(x, 16) + 0x0a).toString(26))
      .join("")
      .slice(0, 32);
  }

  /**
   * Generates an updateXML file from the extension content.
   *
   * If manifest does not include `minimum_chrome_version`, defaults to:
   * - '29.0.0' for CRX2, which is earliest extensions API available
   * - '64.0.3242' for CRX3, which is when Chrome etension packager switched to CRX3
   *
   * BC BREAK `this.updateXML` is not stored anymore (since 1.0.0)
   *
   * @see
   *   [Chrome Extensions APIs]{@link https://developer.chrome.com/extensions/api_index}
   * @see
   *   [Chrome verions]{@link https://en.wikipedia.org/wiki/Google_Chrome_version_history}
   * @see
   *   [Chromium switches to CRX3]{@link https://chromium.googlesource.com/chromium/src.git/+/b8bc9f99ef4ad6223dfdcafd924051561c05ac75}
   * @returns {Buffer}
   */
  generateUpdateXML () {
    if (!this.codebase) {
      throw new Error("No URL provided for update.xml.");
    }

    var browserVersion = this.manifest.minimum_chrome_version
      || (this.version < 3 && "29.0.0") // Earliest version with extensions API
      || "64.0.3242"; // Chrome started generating CRX3 packages

    return Buffer.from(`<?xml version='1.0' encoding='UTF-8'?>
<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>
  <app appid='${this.appId || this.generateAppId()}'>
    <updatecheck codebase='${this.codebase}' version='${this.manifest.version}' prodversionmin='${browserVersion}' />
  </app>
</gupdate>`);
  }
}

module.exports = ChromeExtension;
