/**
 * Encodeur des messages protobuf du format CRX3, écrit à la main.
 *
 * Tous les champs utilisés sont de type `bytes` (wire type 2) : clé en varint,
 * longueur en varint, puis les octets. L'ordre des champs suit leur numéro,
 * comme le fait un encodeur protobuf classique.
 *
 * @see {@link https://chromium.googlesource.com/chromium/src/+/main/components/crx_file/crx3.proto}
 */

/**
 * @typedef {object} AsymmetricKeyProof
 * @property {Uint8Array} publicKey Clé publique RSA, DER SPKI.
 * @property {Uint8Array} signature Signature SHA-256 avec RSA.
 */

/**
 * @typedef {object} CrxFileHeader
 * @property {AsymmetricKeyProof[]} sha256WithRsa
 * @property {Uint8Array} signedHeaderData Un `SignedData` encodé.
 */

const WIRE_TYPE_LENGTH_DELIMITED = 2;

/**
 * Encode un `SignedData` : `bytes crx_id = 1`.
 *
 * @param {{ crxId: Uint8Array }} message
 * @returns {Buffer}
 */
export function encodeSignedData({ crxId }) {
  return Buffer.concat(bytesField(1, crxId));
}

/**
 * Encode un `AsymmetricKeyProof` : `bytes public_key = 1`,
 * `bytes signature = 2`.
 *
 * @param {AsymmetricKeyProof} message
 * @returns {Buffer}
 */
export function encodeAsymmetricKeyProof({ publicKey, signature }) {
  return Buffer.concat([...bytesField(1, publicKey), ...bytesField(2, signature)]);
}

/**
 * Encode un `CrxFileHeader` : `repeated AsymmetricKeyProof sha256_with_rsa = 2`,
 * `bytes signed_header_data = 10000`.
 *
 * @param {CrxFileHeader} message
 * @returns {Buffer}
 */
export function encodeCrxFileHeader({ sha256WithRsa, signedHeaderData }) {
  return Buffer.concat([
    ...sha256WithRsa.flatMap((proof) => bytesField(2, encodeAsymmetricKeyProof(proof))),
    ...bytesField(10000, signedHeaderData),
  ]);
}

/**
 * @param {number} fieldNumber
 * @param {Uint8Array} value
 * @returns {Uint8Array[]} clé, longueur et valeur, à concaténer
 */
function bytesField(fieldNumber, value) {
  if (!(value instanceof Uint8Array)) {
    throw new TypeError(`Le champ ${fieldNumber} doit être un Uint8Array.`);
  }
  return [
    varint(fieldNumber * 8 + WIRE_TYPE_LENGTH_DELIMITED),
    varint(value.byteLength),
    value,
  ];
}

/**
 * Encode un entier positif en varint (7 bits par octet, poids faible d'abord).
 *
 * @param {number} n entier positif, au plus 2^53 - 1
 * @returns {Uint8Array}
 */
export function varint(n) {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new RangeError(`Varint invalide : ${n}`);
  }
  /** @type {number[]} */
  const out = [];
  while (n > 0x7f) {
    out.push((n % 0x80) | 0x80);
    n = Math.floor(n / 0x80);
  }
  out.push(n);
  return Uint8Array.from(out);
}
