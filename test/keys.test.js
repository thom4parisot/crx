import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createPrivateKey, createPublicKey, createSign, createVerify } from "node:crypto";
import { readFile } from "node:fs/promises";
import { appId, generatePrivateKey, publicKey } from "../src/keys.js";

// test/key.pem is a PKCS#1 key. Its public key and ID come from crx 5.x
// (node-rsa `pkcs8-public-pem` and `generateAppId`).
const keyPem = await readFile(new URL("key.pem", import.meta.url));
const publicKeyPem = (
  await readFile(new URL("expectations/public-key.pem", import.meta.url), "utf8")
).trim();
const publicKeyDer = Buffer.from(publicKeyPem.replace(/-----[^-]+-----|\s/g, ""), "base64");
const ID = "eoilidhiokfphdhpmhoaengdkehanjif";

const isWindows = process.platform === "win32";

describe("generatePrivateKey()", () => {
  it("generates a 2048-bit PKCS#8 RSA key by default", () => {
    const pem = generatePrivateKey();
    assert.match(pem, /^-----BEGIN PRIVATE KEY-----\n/);
    const key = createPrivateKey(pem);
    assert.equal(key.asymmetricKeyType, "rsa");
    assert.equal(key.asymmetricKeyDetails?.modulusLength, 2048);
  });

  it("generates a PKCS#1 key on demand", () => {
    const pem = generatePrivateKey({ format: "pkcs1" });
    assert.match(pem, /^-----BEGIN RSA PRIVATE KEY-----\n/);
    assert.equal(createPrivateKey(pem).asymmetricKeyDetails?.modulusLength, 2048);
  });

  it("rejects an unknown format", () => {
    assert.throws(() => generatePrivateKey({ format: /** @type {any} */ ("jwk") }), TypeError);
  });
});

describe("publicKey()", () => {
  it("gives the same DER and PEM as crx 5.x", () => {
    assert.deepEqual(publicKey(keyPem), publicKeyDer);
    assert.deepEqual(publicKey(keyPem, { format: "der" }), publicKeyDer);
    assert.equal(publicKey(keyPem, { format: "pem" }).trim(), publicKeyPem);
  });

  it("accepts every key form", () => {
    const key = createPrivateKey(keyPem);
    const forms = [
      keyPem.toString("utf8"),
      new Uint8Array(keyPem),
      key,
      key.export({ type: "pkcs8", format: "pem" }),
      key.export({ type: "pkcs8", format: "der" }),
      key.export({ type: "pkcs1", format: "der" }),
      publicKeyDer,
      publicKeyPem,
      Buffer.from(publicKeyPem),
      createPublicKey(keyPem),
    ];
    for (const form of forms) {
      assert.deepEqual(publicKey(form), publicKeyDer);
    }
  });

  it("matches the generated private key", () => {
    const pem = generatePrivateKey();
    const signature = createSign("sha256").update("crx").sign(pem);
    const ok = createVerify("sha256")
      .update("crx")
      .verify({ key: publicKey(pem), format: "der", type: "spki" }, signature);
    assert.ok(ok);
  });

  it("rejects an unreadable key", () => {
    assert.throws(() => publicKey(Buffer.from("not a key")), TypeError);
    assert.throws(() => publicKey(/** @type {any} */ (42)), TypeError);
    assert.throws(() => publicKey(keyPem, { format: /** @type {any} */ ("jwk") }), TypeError);
  });
});

describe("appId()", () => {
  it("gives the same ID as crx 5.x for test/key.pem", () => {
    assert.equal(appId(keyPem), ID);
    assert.equal(appId(keyPem.toString("utf8")), ID);
    assert.equal(appId(publicKeyDer), ID);
    assert.equal(appId(publicKeyPem), ID);
    assert.equal(appId(createPrivateKey(keyPem)), ID);
  });

  it("hashes a POSIX path in UTF-8", { skip: isWindows && "POSIX only" }, () => {
    assert.equal(appId("/usr/local/extension"), "ioglhmppkolgcgoonkfdbjkcedfjhbcd");
  });

  it(
    "hashes a Windows path in UTF-16, drive letter uppercased",
    { skip: !isWindows && "Windows only" },
    () => {
      assert.equal(appId("c:\\a"), "igchicfaapedlfgmepccnpolhajaphik");
      assert.equal(appId("C:\\a"), "igchicfaapedlfgmepccnpolhajaphik");
    },
  );
});
