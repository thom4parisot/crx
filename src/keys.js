import {
  KeyObject,
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
} from "node:crypto";

/**
 * Key input: PEM (string or bytes), DER (bytes) or `KeyObject`.
 * A PEM private key can be PKCS#1 (`BEGIN RSA PRIVATE KEY`) or PKCS#8.
 *
 * @typedef {string | Uint8Array | KeyObject} KeyInput
 */

const PEM_PREFIX = "-----BEGIN";

/**
 * Generates a 2048-bit RSA private key, PEM encoded.
 *
 * `pkcs1` (`BEGIN RSA PRIVATE KEY`) is available for tools expecting it;
 * `pkcs8` (`BEGIN PRIVATE KEY`) is the default.
 *
 * @param {{ format?: "pkcs8" | "pkcs1" }} [options]
 * @returns {string}
 */
export function generatePrivateKey({ format = "pkcs8" } = {}) {
  if (format !== "pkcs8" && format !== "pkcs1") {
    throw new TypeError(`Unknown private key format: ${format}`);
  }
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: format, format: "pem" },
    publicKeyEncoding: { type: "spki", format: "der" },
  });
  return privateKey;
}

/**
 * @overload
 * @param {KeyInput} key
 * @param {{ format?: "der" }} [options]
 * @returns {Buffer}
 */
/**
 * @overload
 * @param {KeyInput} key
 * @param {{ format: "pem" }} options
 * @returns {string}
 */
/**
 * Computes the SPKI public key of a private key (a public key is accepted
 * too, and returned normalized).
 *
 * @param {KeyInput} key
 * @param {{ format?: "der" | "pem" }} [options]
 * @returns {Buffer | string}
 */
export function publicKey(key, { format = "der" } = {}) {
  const keyObject = toPublicKeyObject(key);
  if (format === "der") {
    return keyObject.export({ type: "spki", format: "der" });
  }
  if (format === "pem") {
    return /** @type {string} */ (keyObject.export({ type: "spki", format: "pem" }));
  }
  throw new TypeError(`Unknown public key format: ${format}`);
}

/**
 * Computes a Chrome extension ID (32 letters from `a` to `p`).
 *
 * - From a key (public or private, PEM, DER or `KeyObject`): SHA-256 of the
 *   DER SPKI public key, the ID of a packed extension.
 * - From a path (any string that is not PEM): SHA-256 of the path, the ID of
 *   an unpacked extension. As Chrome does, on Windows the path is hashed in
 *   UTF-16LE with an uppercase drive letter; elsewhere in UTF-8.
 *
 * @param {KeyInput} keyOrPath
 * @returns {string}
 */
export function appId(keyOrPath) {
  if (typeof keyOrPath === "string" && !isPem(keyOrPath)) {
    return idFromHash(createHash("sha256").update(pathBytes(keyOrPath)).digest());
  }
  const der = publicKey(keyOrPath, { format: "der" });
  return idFromHash(createHash("sha256").update(der).digest());
}

/**
 * Bytes of a path, as Chrome hashes them on the current platform.
 *
 * @param {string} path
 * @returns {Buffer}
 */
function pathBytes(path) {
  // Only one branch runs on a given platform; the CI covers both.
  /* node:coverage disable */
  if (process.platform === "win32") {
    return Buffer.from(
      path.replace(/^[a-z]:/, (drive) => drive.toUpperCase()),
      "utf16le",
    );
  }
  return Buffer.from(path, "utf8");
  /* node:coverage enable */
}

/**
 * First 16 bytes of the hash, each nibble from 0 to 15 mapped to a letter
 * from `a` to `p`.
 *
 * @param {Buffer} hash
 * @returns {string}
 */
function idFromHash(hash) {
  let id = "";
  for (const byte of hash.subarray(0, 16)) {
    id += String.fromCharCode(97 + (byte >> 4), 97 + (byte & 0x0f));
  }
  return id;
}

/**
 * @param {string | Uint8Array} key
 * @returns {boolean}
 */
function isPem(key) {
  const text = typeof key === "string" ? key : Buffer.from(key.subarray(0, 64)).toString("latin1");
  return text.trimStart().startsWith(PEM_PREFIX);
}

/**
 * Reads a key, public or private, in any form, and returns the matching
 * public key.
 *
 * @param {KeyInput} key
 * @returns {KeyObject}
 */
function toPublicKeyObject(key) {
  if (key instanceof KeyObject) {
    return key.type === "public" ? key : createPublicKey(key);
  }
  if (typeof key === "string") {
    // createPublicKey reads PEM private keys too (PKCS#1 and PKCS#8).
    return createPublicKey(key);
  }
  if (!(key instanceof Uint8Array)) {
    throw new TypeError("Key must be a PEM string, bytes or a KeyObject.");
  }
  const bytes = Buffer.from(key);
  if (isPem(bytes)) {
    return createPublicKey(bytes);
  }
  for (const type of /** @type {const} */ (["spki", "pkcs1"])) {
    try {
      return createPublicKey({ key: bytes, format: "der", type });
    } catch {
      // Try the next format.
    }
  }
  for (const type of /** @type {const} */ (["pkcs8", "pkcs1"])) {
    try {
      return createPublicKey(createPrivateKey({ key: bytes, format: "der", type }));
    } catch {
      // Try the next format.
    }
  }
  throw new TypeError("Unreadable DER key: neither SPKI, PKCS#1 nor PKCS#8.");
}
