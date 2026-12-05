import { createHash, createSign } from "node:crypto";
import { encodeCrxFileHeader, encodeSignedData } from "./protobuf.js";

/**
 * Magic number of CRX files.
 * @see {@link https://chromium.googlesource.com/chromium/src/+/main/components/crx_file/crx3.proto}
 */
const kSignature = Buffer.from("Cr24", "latin1");

/** Format version, as a 32-bit little-endian number. */
const kVersion = Buffer.from([3, 0, 0, 0]);

/** Prefix of the signed data. */
const kSignatureContext = Buffer.from("CRX3 SignedData\x00", "latin1");

/** CRX IDs are the first 16 bytes of the SHA-256 of the public key. */
const CRX_ID_SIZE = 16;

/**
 * Generates a signed CRX3 package from the extension content.
 *
 * Based on `crx_creator` from the Chromium project.
 *
 * @see {@link https://chromium.googlesource.com/chromium/src/+/main/components/crx_file/crx_creator.cc}
 * @param {import("./keys.js").KeyInput} privateKey PEM private key.
 * @param {Uint8Array} publicKey DER SPKI public key.
 * @param {Uint8Array} contents Zip archive.
 * @returns {Buffer}
 */
export default function generatePackage(privateKey, publicKey, contents) {
  const crxId = createHash("sha256").update(publicKey).digest().subarray(0, CRX_ID_SIZE);
  const signedHeaderData = encodeSignedData({ crxId });

  const header = encodeCrxFileHeader({
    sha256WithRsa: [
      {
        publicKey,
        signature: generateSignature(privateKey, signedHeaderData, contents),
      },
    ],
    signedHeaderData,
  });

  return Buffer.concat([kSignature, kVersion, uint32LE(header.length), header, contents]);
}

/**
 * Signs the context, the size and content of the signed header data, then
 * the zip content.
 *
 * @param {import("./keys.js").KeyInput} privateKey
 * @param {Uint8Array} signedHeaderData
 * @param {Uint8Array} contents
 * @returns {Buffer}
 */
function generateSignature(privateKey, signedHeaderData, contents) {
  return createSign("sha256")
    .update(kSignatureContext)
    .update(uint32LE(signedHeaderData.length))
    .update(signedHeaderData)
    .update(contents)
    .sign(privateKey);
}

/**
 * @param {number} n
 * @returns {Buffer}
 */
function uint32LE(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
}
