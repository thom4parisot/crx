/* global require, __dirname, Buffer */
"use strict";

var fs = require("fs");
var os = require("os");
var path = require("path");
var test = require("tape");
var execFile = require("child_process").execFile;

var join = path.join;
var CLI = join(__dirname, "..", "src", "cli.js");
var EXTENSION = join(__dirname, "myFirstExtension");
var KEY = join(__dirname, "key.pem");

function tmpDir() {
  return fs.mkdtempSync(join(os.tmpdir(), "crx-cli-"));
}

/**
 * Runs the CLI and resolves to {code, stdout (Buffer), stderr (string)}.
 */
function crx(args, cwd) {
  return new Promise(function(resolve) {
    execFile(
      process.execPath,
      [CLI].concat(args),
      { cwd: cwd || tmpDir(), encoding: "buffer" },
      function(err, stdout, stderr) {
        resolve({
          code: err ? err.code : 0,
          stdout: stdout,
          stderr: stderr.toString()
        });
      }
    );
  });
}

/**
 * One line on stderr, no stack trace, exit code 1.
 */
function assertCleanError(t, result, pattern) {
  t.deepEqual(
    {code: result.code, message: pattern.test(result.stderr), stack: /\n\s+at /.test(result.stderr)},
    {code: 1, message: true, stack: false},
    "clean error: " + result.stderr.trim()
  );
}

test("cli: keygen", function(t) {
  var dir = tmpDir();
  var keyPath = join(dir, "key.pem");

  crx(["keygen", dir])
    .then(function(result) {
      t.equal(result.code, 0);
      t.ok(/BEGIN PRIVATE KEY/.test(fs.readFileSync(keyPath, "utf8")), "pkcs8 key");

      return crx(["keygen", dir]);
    })
    .then(function(result) {
      assertCleanError(t, result, /^crx: key\.pem already exists/);

      return crx(["keygen", dir, "--force", "--crx-version", "2"]);
    })
    .then(function(result) {
      t.equal(result.code, 0);
      t.ok(/BEGIN RSA PRIVATE KEY/.test(fs.readFileSync(keyPath, "utf8")), "pkcs1 key");

      // without directory: uses the current working directory
      return crx(["keygen"], dir);
    })
    .then(function(result) {
      assertCleanError(t, result, /^crx: key\.pem already exists/);
    })
    .then(t.end, t.end);
});

test("cli: pack to file, stdout and default file name", function(t) {
  var dir = tmpDir();
  var output = join(dir, "out.crx");

  crx(["pack", EXTENSION, "-p", KEY, "-o", output])
    .then(function(result) {
      t.equal(result.code, 0);
      t.equal(fs.readFileSync(output).slice(0, 4).toString(), "Cr24");

      return crx(["pack", EXTENSION, "-p", KEY, "--stdout"]);
    })
    .then(function(result) {
      t.equal(result.code, 0);
      // the zip entries order is not deterministic (yet): compare header and size
      t.equal(result.stdout.slice(0, 4).toString(), "Cr24");
      t.equal(result.stdout.length, fs.readFileSync(output).length, "--stdout matches -o output size");

      return crx(["pack", EXTENSION, "-p", KEY], dir);
    })
    .then(function(result) {
      t.equal(result.code, 0);
      t.equal(result.stdout.length, 0, "nothing written on stdout");
      t.ok(fs.existsSync(join(dir, path.basename(dir) + ".crx")), "<cwd name>.crx is created");
    })
    .then(t.end, t.end);
});

test("cli: pack without directory nor key", function(t) {
  var dir = tmpDir();
  var ext = join(dir, "ext");

  fs.mkdirSync(ext);
  fs.readdirSync(EXTENSION)
    .filter(f => f !== "key.pem")
    .forEach(f => fs.copyFileSync(join(EXTENSION, f), join(ext, f)));

  crx(["pack", "-o", join(dir, "out.crx")], ext)
    .then(function(result) {
      t.equal(result.code, 0);
      t.ok(/Created new private key/.test(result.stderr));
      t.ok(fs.existsSync(join(dir, "key.pem")), "key created next to the directory");
      t.ok(fs.existsSync(join(dir, "out.crx")));
    })
    .then(t.end, t.end);
});

test("cli: pack --zip-output", function(t) {
  var dir = tmpDir();
  var output = join(dir, "out.zip");

  crx(["pack", EXTENSION, "-p", KEY, "--zip-output", output])
    .then(function(result) {
      t.equal(result.code, 0);
      t.equal(fs.readFileSync(output).slice(0, 2).toString(), "PK");
    })
    .then(t.end, t.end);
});

test("cli: pack errors", function(t) {
  crx(["pack", EXTENSION, "-p", KEY, "-o", "out.zip"])
    .then(function(result) {
      assertCleanError(t, result, /^crx: -o file is expected to have a `\.crx` suffix/);

      return crx(["pack", EXTENSION, "-p", KEY, "--zip-output", "out.crx"]);
    })
    .then(function(result) {
      assertCleanError(t, result, /^crx: --zip-output file is expected to have a `\.zip` suffix/);

      return crx(["pack", join(__dirname, "does-not-exist"), "-p", KEY, "-o", "out.crx"]);
    })
    .then(function(result) {
      assertCleanError(t, result, /^crx: Cannot find module/);

      // a directory instead of a key file
      return crx(["pack", EXTENSION, "-p", __dirname, "-o", "out.crx"]);
    })
    .then(function(result) {
      assertCleanError(t, result, /^crx: EISDIR/);
    })
    .then(t.end, t.end);
});
