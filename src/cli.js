#!/usr/bin/env node

var path = require("path");
var fs = require("fs");
var rsa = require("node-rsa");
var {promisify} = require("util");
var writeFile = promisify(fs.writeFile);
var readFile = promisify(fs.readFile);
var access = promisify(fs.access);

var program = require("commander");
var ChromeExtension = require(".");
var pkg = require("../package.json");

var resolve = path.resolve;
var join = path.join;

var cwd = process.cwd();

program.version(pkg.version);
// coming soon
// .option("-x, --xml", "output autoupdate xml instead of extension ")

program
  .command("keygen [directory]")
  .option("--force", "overwrite the private key if it exists")
  .option(
    "-c, --crx-version [number]",
    "CRX format version, can be either 2 or 3, defaults to 3",
    parseInt
  )
  .description("generate a private key in [directory]/key.pem")
  .action(run(keygen));

program
  .command("pack [directory]")
  .description("pack [directory] into a .crx extension")
  .option(
    "-o, --output <file>",
    "write the crx content to <file>, defaults to <current directory name>.crx"
  )
  .option("--stdout", "write the crx content to stdout instead of a file")
  .option("--zip-output <file>", "write the zip content to <file>")
  .option(
    "-p, --private-key <file>",
    "relative path to private key [key.pem], defaults to [directory/../key.pem]")
  .option(
    "-b, --max-buffer <total>",
    "deprecated, has no effect"
  )
  .option(
    "-c, --crx-version [number]",
    "CRX format version, can be either 2 or 3, defaults to 3",
    parseInt
  )
  .action(run(pack));

program.parse(process.argv);


/**
 * Wraps a command so that any error (thrown or rejected) is reported
 * as a single line on stderr, with a non-zero exit code.
 *
 * @param {Function} command
 * @returns {Function}
 */
function run(command) {
  return function() {
    var args = arguments;

    return Promise.resolve()
      .then(() => command.apply(null, args))
      .catch(function(err) {
        process.stderr.write("crx: " + err.message + "\n");
        process.exitCode = 1;
      });
  };
}

/**
 * Generate a new key file
 * @param {String} keyPath path of the key file to create
 * @param {Object} opts
 * @returns {Promise}
 */
function generateKeyFile(keyPath, opts) {
  // Chromium (tested on 72.0.3626.109) which generates CRX v3 files requires pkcs8 key
  var pkcs = "pkcs" + (opts.crxVersion === 2 ? "1" : "8") + "-private-pem";

  return Promise.resolve(new rsa({ b: 2048 }))
    .then(key => key.exportKey(pkcs))
    .then(keyVal => writeFile(keyPath, keyVal))
  ;
}

function keygen(dir, program) {
  dir = dir ? resolve(cwd, dir) : cwd;

  var keyPath = join(dir, "key.pem");

  return access(keyPath)
    .then(() => true, () => false)
    .then(function(exists) {
      if (exists && !program.force) {
        throw new Error("key.pem already exists in the given location.");
      }

      return generateKeyFile(keyPath, program);
    });
}

function pack(dir, program) {
  var input = dir ? resolve(cwd, dir) : cwd;
  var keyPath = program.privateKey
    ? resolve(cwd, program.privateKey)
    : join(input, "..", "key.pem");

  if (program.output) {
    if (path.extname(program.output) !== ".crx") {
      throw new Error(
        "-o file is expected to have a `.crx` suffix: [" +
          program.output +
          "] was given."
      );
    }
  }

  if (program.zipOutput) {
    if (path.extname(program.zipOutput) !== ".zip") {
      throw new Error(
        "--zip-output file is expected to have a `.zip` suffix: [" +
          program.zipOutput +
          "] was given."
      );
    }
  }

  var crx = new ChromeExtension({
    rootDirectory: input,
    maxBuffer: program.maxBuffer,
    version: program.crxVersion || 3
  });

  return readFile(keyPath)
    .then(null, function(err) {
      // If the key file doesn't exist, create one
      if (err.code === "ENOENT") {
        return generateKeyFile(keyPath, program).then(() => {
          process.stderr.write("Created new private key at: " + keyPath + ".\n");
          return readFile(keyPath);
        });
      } else {
        throw err;
      }
    })
    .then(function(key) {
      crx.privateKey = key;

      return crx.load();
    })
    .then(() => crx.loadContents())
    .then(function(fileBuffer) {
      if (program.zipOutput) {
        return writeFile(resolve(cwd, program.zipOutput), fileBuffer);
      }

      return crx.pack(fileBuffer).then(function(crxBuffer) {
        if (program.stdout) {
          return new Promise(done => process.stdout.write(crxBuffer, done));
        }

        var output = program.output || path.basename(cwd) + ".crx";

        return writeFile(resolve(cwd, output), crxBuffer);
      });
    });
}

module.exports = program;
