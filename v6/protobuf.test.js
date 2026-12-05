import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import {
  encodeAsymmetricKeyProof,
  encodeCrxFileHeader,
  encodeSignedData,
  varint,
} from "./protobuf.js";

// Référence : encodeur généré par pbf, utilisé jusqu'en 5.x. Chemins en
// variables : modules CommonJS sans types, que tsc n'a pas à résoudre.
const require = createRequire(import.meta.url);
const pbfModule = "pbf";
const referenceModule = "../src/crx3.js.pb";
const Pbf = require(pbfModule);
const reference = require(referenceModule);

/**
 * @param {(obj: any, pbf: any) => void} write
 * @param {object} obj
 * @returns {Buffer}
 */
function encodeWithPbf(write, obj) {
  const pbf = new Pbf();
  write(obj, pbf);
  return Buffer.from(pbf.finish());
}

/**
 * Tailles choisies autour des seuils de varint (1, 2 et 3 octets de longueur).
 */
const sizes = [0, 1, 16, 127, 128, 255, 256, 294, 16383, 16384, 70000];

describe("varint()", () => {
  it("encode les valeurs de référence", () => {
    assert.deepEqual(varint(0), Uint8Array.of(0));
    assert.deepEqual(varint(1), Uint8Array.of(1));
    assert.deepEqual(varint(127), Uint8Array.of(0x7f));
    assert.deepEqual(varint(128), Uint8Array.of(0x80, 0x01));
    assert.deepEqual(varint(300), Uint8Array.of(0xac, 0x02));
    assert.deepEqual(varint(80002), Uint8Array.of(0x82, 0xf1, 0x04));
    assert.deepEqual(varint(2 ** 32), Uint8Array.of(0x80, 0x80, 0x80, 0x80, 0x10));
  });

  it("refuse les valeurs invalides", () => {
    assert.throws(() => varint(-1), RangeError);
    assert.throws(() => varint(1.5), RangeError);
    assert.throws(() => varint(2 ** 53), RangeError);
  });
});

describe("encodeurs CRX3, octet par octet contre pbf", () => {
  it("SignedData", () => {
    for (const size of [0, 16, 200]) {
      const crxId = randomBytes(size);
      assert.deepEqual(
        encodeSignedData({ crxId }),
        encodeWithPbf(reference.SignedData.write, { crx_id: crxId })
      );
    }
  });

  it("AsymmetricKeyProof", () => {
    for (const size of sizes) {
      const publicKey = randomBytes(size);
      const signature = randomBytes(256);
      assert.deepEqual(
        encodeAsymmetricKeyProof({ publicKey, signature }),
        encodeWithPbf(reference.AsymmetricKeyProof.write, {
          public_key: publicKey,
          signature,
        })
      );
    }
  });

  it("CrxFileHeader avec une ou plusieurs preuves", () => {
    for (const size of sizes) {
      for (const proofs of [0, 1, 3]) {
        const sha256WithRsa = Array.from({ length: proofs }, () => ({
          publicKey: randomBytes(294),
          signature: randomBytes(size),
        }));
        const signedHeaderData = encodeSignedData({ crxId: randomBytes(16) });

        assert.deepEqual(
          encodeCrxFileHeader({ sha256WithRsa, signedHeaderData }),
          encodeWithPbf(reference.CrxFileHeader.write, {
            sha256_with_rsa: sha256WithRsa.map((p) => ({
              public_key: p.publicKey,
              signature: p.signature,
            })),
            signed_header_data: signedHeaderData,
          }),
          `${proofs} preuve(s), signature de ${size} octets`
        );
      }
    }
  });

  it("refuse un champ qui n'est pas un Uint8Array", () => {
    assert.throws(
      () => encodeSignedData({ crxId: /** @type {any} */ ("abc") }),
      TypeError
    );
  });
});
