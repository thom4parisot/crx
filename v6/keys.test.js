import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createPrivateKey, createSign, createVerify } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { appId, generatePrivateKey, publicKey } from "./keys.js";

// Références de la 5.x : node-rsa et ChromeExtension#generateAppId. Chemins
// en variables : modules CommonJS sans types, que tsc n'a pas à résoudre.
const require = createRequire(import.meta.url);
const nodeRsaModule = "node-rsa";
const crxModule = "../src/index.js";
const RSA = require(nodeRsaModule);
const ChromeExtension = require(crxModule);

const keyPem = readFileSync(new URL("../test/key.pem", import.meta.url));

/**
 * @param {Buffer | string} keyOrPath
 * @returns {string}
 */
const legacyAppId = (keyOrPath) => new ChromeExtension({}).generateAppId(keyOrPath);

describe("generatePrivateKey()", () => {
  it("génère une clé RSA 2048 PKCS#8 par défaut", () => {
    const pem = generatePrivateKey();
    assert.match(pem, /^-----BEGIN PRIVATE KEY-----\n/);
    const key = createPrivateKey(pem);
    assert.equal(key.asymmetricKeyType, "rsa");
    assert.equal(key.asymmetricKeyDetails?.modulusLength, 2048);
  });

  it("génère une clé PKCS#1 sur demande, lisible par node-rsa", () => {
    const pem = generatePrivateKey({ format: "pkcs1" });
    assert.match(pem, /^-----BEGIN RSA PRIVATE KEY-----\n/);
    assert.equal(new RSA(pem).getKeySize(), 2048);
  });

  it("refuse un format inconnu", () => {
    assert.throws(
      () => generatePrivateKey({ format: /** @type {any} */ ("jwk") }),
      TypeError
    );
  });
});

describe("publicKey()", () => {
  const rsa = new RSA(keyPem);

  it("donne le même DER que node-rsa (pkcs8-public-der)", () => {
    assert.deepEqual(publicKey(keyPem), rsa.exportKey("pkcs8-public-der"));
    assert.deepEqual(publicKey(keyPem, { format: "der" }), rsa.exportKey("pkcs8-public-der"));
  });

  it("donne le même PEM que node-rsa (pkcs8-public-pem)", () => {
    assert.equal(
      publicKey(keyPem, { format: "pem" }).trim(),
      rsa.exportKey("pkcs8-public-pem").trim()
    );
  });

  it("accepte toutes les formes de clé", () => {
    const expected = publicKey(keyPem);
    const key = createPrivateKey(keyPem);
    const forms = [
      keyPem.toString("utf8"),
      new Uint8Array(keyPem),
      key,
      key.export({ type: "pkcs8", format: "pem" }),
      key.export({ type: "pkcs8", format: "der" }),
      key.export({ type: "pkcs1", format: "der" }),
      expected,
      publicKey(keyPem, { format: "pem" }),
      rsa.exportKey("pkcs1-public-der"),
    ];
    for (const form of forms) {
      assert.deepEqual(publicKey(form), expected);
    }
  });

  it("correspond à la clé privée générée", () => {
    const pem = generatePrivateKey();
    const signature = createSign("sha256").update("crx").sign(pem);
    const ok = createVerify("sha256")
      .update("crx")
      .verify({ key: publicKey(pem), format: "der", type: "spki" }, signature);
    assert.ok(ok);
  });

  it("refuse une clé illisible", () => {
    assert.throws(() => publicKey(Buffer.from("pas une clé")), TypeError);
    assert.throws(() => publicKey(/** @type {any} */ (42)), TypeError);
    assert.throws(() => publicKey(keyPem, { format: /** @type {any} */ ("jwk") }), TypeError);
  });
});

describe("appId()", () => {
  const expected = legacyAppId(new RSA(keyPem).exportKey("pkcs8-public-der"));

  it("donne le même identifiant que generateAppId pour test/key.pem", () => {
    assert.match(expected, /^[a-p]{32}$/);
    assert.equal(appId(keyPem), expected);
    assert.equal(appId(keyPem.toString("utf8")), expected);
    assert.equal(appId(publicKey(keyPem)), expected);
    assert.equal(appId(publicKey(keyPem, { format: "pem" })), expected);
    assert.equal(appId(createPrivateKey(keyPem)), expected);
  });

  it("donne le même identifiant que generateAppId pour un chemin", () => {
    const paths = [
      "/Users/moi/extension",
      "c:\\Users\\moi\\extension",
      "C:\\Users\\moi\\extension",
      "D:/projets/été",
      "relatif/dossier",
    ];
    for (const path of paths) {
      assert.equal(appId(path), legacyAppId(path), path);
    }
    assert.equal(appId("c:\\ext"), appId("C:\\ext"));
  });
});
