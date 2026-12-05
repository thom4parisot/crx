import { createSign } from "node:crypto";

/**
 * Generates a CRX2 package: header, public key, SHA-1 signature, then the
 * zip content.
 *
 * @deprecated Chrome refuses CRX2 packages since version 73.
 * @param {import("./keys.js").KeyInput} privateKey PEM private key.
 * @param {Uint8Array} publicKey DER SPKI public key.
 * @param {Uint8Array} contents Zip archive.
 * @returns {Buffer}
 */
export default function generatePackage(privateKey, publicKey, contents) {
  const signature = createSign("sha1").update(contents).sign(privateKey);

  const header = Buffer.alloc(16);
  header.write("Cr24", 0, "latin1");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(publicKey.length, 8);
  header.writeUInt32LE(signature.length, 12);

  return Buffer.concat([header, publicKey, signature, contents]);
}
