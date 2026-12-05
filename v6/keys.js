import {
  KeyObject,
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
} from "node:crypto";

/**
 * Clé acceptée en entrée : PEM (texte ou octets), DER (octets) ou `KeyObject`.
 * Une clé privée PEM peut être PKCS#1 (`BEGIN RSA PRIVATE KEY`) ou PKCS#8.
 *
 * @typedef {string | Uint8Array | KeyObject} KeyInput
 */

const PEM_PREFIX = "-----BEGIN";

/**
 * Génère une clé privée RSA 2048 bits au format PEM.
 *
 * `pkcs1` (`BEGIN RSA PRIVATE KEY`) reste disponible pour les outils qui
 * l'attendent ; `pkcs8` (`BEGIN PRIVATE KEY`) est le format par défaut.
 *
 * @param {{ format?: "pkcs8" | "pkcs1" }} [options]
 * @returns {string}
 */
export function generatePrivateKey({ format = "pkcs8" } = {}) {
  if (format !== "pkcs8" && format !== "pkcs1") {
    throw new TypeError(`Format de clé privée inconnu : ${format}`);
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
 * Calcule la clé publique SPKI d'une clé privée (une clé publique est
 * acceptée aussi, et renvoyée normalisée).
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
  throw new TypeError(`Format de clé publique inconnu : ${format}`);
}

/**
 * Calcule l'identifiant d'extension Chrome (32 lettres de `a` à `p`).
 *
 * - Pour une clé (publique ou privée, PEM, DER ou `KeyObject`), l'identifiant
 *   vient du SHA-256 de la clé publique DER SPKI : c'est celui d'une
 *   extension empaquetée.
 * - Pour un chemin (toute chaîne qui n'est pas un PEM), l'identifiant vient du
 *   SHA-256 du chemin : c'est celui d'une extension chargée non empaquetée.
 *   Comme Chrome, un chemin Windows (`c:\…`) est hashé en UTF-16LE avec la
 *   lettre de lecteur en majuscule ; les autres en UTF-8.
 *
 * @param {KeyInput} keyOrPath
 * @returns {string}
 */
export function appId(keyOrPath) {
  if (typeof keyOrPath === "string" && !isPem(keyOrPath)) {
    return idFromHash(hashPath(keyOrPath));
  }
  const der = publicKey(keyOrPath, { format: "der" });
  return idFromHash(createHash("sha256").update(der).digest());
}

/**
 * @param {string} path
 * @returns {Buffer}
 */
function hashPath(path) {
  const isWindowsPath = /^[A-Za-z]:/.test(path);
  const data = isWindowsPath
    ? Buffer.from(path[0].toUpperCase() + path.slice(1), "utf16le")
    : Buffer.from(path, "utf8");
  return createHash("sha256").update(data).digest();
}

/**
 * Les 16 premiers octets du hash, chaque quartet de 0 à 15 traduit en
 * lettre de `a` à `p`.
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
  const head = typeof key === "string"
    ? key.trimStart().slice(0, PEM_PREFIX.length)
    : Buffer.from(key.subarray(0, 64)).toString("latin1").trimStart().slice(0, PEM_PREFIX.length);
  return head === PEM_PREFIX;
}

/**
 * Lit une clé, publique ou privée, sous toutes ses formes et renvoie la clé
 * publique correspondante.
 *
 * @param {KeyInput} key
 * @returns {KeyObject}
 */
function toPublicKeyObject(key) {
  if (key instanceof KeyObject) {
    return key.type === "public" ? key : createPublicKey(key);
  }
  if (typeof key === "string" || isPem(key)) {
    // createPublicKey lit aussi les clés privées PEM (PKCS#1 et PKCS#8).
    return createPublicKey(typeof key === "string" ? key : Buffer.from(key));
  }
  if (!(key instanceof Uint8Array)) {
    throw new TypeError("La clé doit être une chaîne PEM, des octets ou un KeyObject.");
  }
  const der = Buffer.from(key);
  for (const type of /** @type {const} */ (["spki", "pkcs1"])) {
    try {
      return createPublicKey({ key: der, format: "der", type });
    } catch {
      // Essayer le format suivant.
    }
  }
  for (const type of /** @type {const} */ (["pkcs8", "pkcs1"])) {
    try {
      return createPublicKey(createPrivateKey({ key: der, format: "der", type }));
    } catch {
      // Essayer le format suivant.
    }
  }
  throw new TypeError("Clé DER illisible : ni SPKI, ni PKCS#1, ni PKCS#8.");
}
