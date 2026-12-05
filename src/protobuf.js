/**
 * Hand-written encoder for the protobuf messages of the CRX3 format.
 *
 * Every field used is of type `bytes` (wire type 2): varint key, varint
 * length, then the bytes. Fields are written in field number order, as a
 * regular protobuf encoder does.
 *
 * @see {@link https://chromium.googlesource.com/chromium/src/+/main/components/crx_file/crx3.proto}
 */

/**
 * @typedef {object} AsymmetricKeyProof
 * @property {Uint8Array} publicKey RSA public key, DER SPKI.
 * @property {Uint8Array} signature SHA-256 with RSA signature.
 */

/**
 * @typedef {object} CrxFileHeader
 * @property {AsymmetricKeyProof[]} sha256WithRsa
 * @property {Uint8Array} signedHeaderData An encoded `SignedData`.
 */

const WIRE_TYPE_LENGTH_DELIMITED = 2;

/**
 * Encodes a `SignedData`: `bytes crx_id = 1`.
 *
 * @param {{ crxId: Uint8Array }} message
 * @returns {Buffer}
 */
export function encodeSignedData({ crxId }) {
  return Buffer.concat(bytesField(1, crxId));
}

/**
 * Encodes an `AsymmetricKeyProof`: `bytes public_key = 1`,
 * `bytes signature = 2`.
 *
 * @param {AsymmetricKeyProof} message
 * @returns {Buffer}
 */
export function encodeAsymmetricKeyProof({ publicKey, signature }) {
  return Buffer.concat([...bytesField(1, publicKey), ...bytesField(2, signature)]);
}

/**
 * Encodes a `CrxFileHeader`: `repeated AsymmetricKeyProof sha256_with_rsa = 2`,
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
 * @returns {Uint8Array[]} key, length and value, to concatenate
 */
function bytesField(fieldNumber, value) {
  if (!(value instanceof Uint8Array)) {
    throw new TypeError(`Field ${fieldNumber} must be a Uint8Array.`);
  }
  return [varint(fieldNumber * 8 + WIRE_TYPE_LENGTH_DELIMITED), varint(value.byteLength), value];
}

/**
 * Encodes a positive integer as a varint (7 bits per byte, least significant
 * first).
 *
 * @param {number} n positive integer, at most 2^53 - 1
 * @returns {Uint8Array}
 */
export function varint(n) {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new RangeError(`Invalid varint: ${n}`);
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
