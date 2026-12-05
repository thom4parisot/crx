#!/usr/bin/env node

import { access, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import ChromeExtension from "./index.js";
import { generatePrivateKey } from "./keys.js";

const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));

const HELP = `Usage: crx [options] [command]

Options:
  -V, --version                   output the version number
  -h, --help                      output usage information

Commands:
  keygen [options] [directory]    generate a private key in [directory]/key.pem
    --force                       overwrite the private key if it exists
    -c, --crx-version <number>    CRX format version, can be either 2 or 3, defaults to 3

  pack [options] [directory]      pack [directory] into a .crx extension
    -o, --output <file>           write the crx content to <file>, defaults to <current directory name>.crx
    --stdout                      write the crx content to stdout instead of a file
    --zip-output <file>           write the zip content to <file>
    -p, --private-key <file>      relative path to private key [key.pem], defaults to [directory/../key.pem]
    -b, --max-buffer <total>      deprecated, has no effect
    -c, --crx-version <number>    CRX format version, can be either 2 or 3, defaults to 3

  xml [options] [directory]       write the update.xml of [directory], to host the extension yourself
    --codebase <url>              URL of the .crx file, required
    -o, --output <file>           write the XML to <file>, defaults to update.xml
    --stdout                      write the XML to stdout instead of a file
    -p, --private-key <file>      relative path to private key [key.pem], defaults to [directory/../key.pem]
    -c, --crx-version <number>    CRX format version, can be either 2 or 3, defaults to 3

The private key must exist: create it once with 'crx keygen' and keep it,
it defines the extension ID.
`;

/** @type {import("node:util").ParseArgsOptionsConfig} */
const CRX_VERSION = { "crx-version": { type: "string", short: "c" } };

const COMMANDS = {
  keygen: {
    options: { ...CRX_VERSION, force: { type: "boolean" } },
    run: keygen,
  },
  pack: {
    options: {
      ...CRX_VERSION,
      output: { type: "string", short: "o" },
      stdout: { type: "boolean" },
      "zip-output": { type: "string" },
      "private-key": { type: "string", short: "p" },
      "max-buffer": { type: "string", short: "b" },
    },
    run: pack,
  },
  xml: {
    options: {
      ...CRX_VERSION,
      codebase: { type: "string" },
      output: { type: "string", short: "o" },
      stdout: { type: "boolean" },
      "private-key": { type: "string", short: "p" },
    },
    run: xml,
  },
};

/**
 * @typedef {object} CommandOptions
 * @property {boolean} [force]
 * @property {string} [crx-version]
 * @property {string} [output]
 * @property {boolean} [stdout]
 * @property {string} [zip-output]
 * @property {string} [private-key]
 * @property {string} [max-buffer]
 * @property {string} [codebase]
 */

/**
 * Runs the command line, and reports any error as a single line on stderr,
 * with a non-zero exit code.
 *
 * @param {string[]} argv
 */
async function main(argv) {
  try {
    const [first, ...rest] = argv;

    if (first === "-V" || first === "--version") {
      process.stdout.write(`${version}\n`);
      return;
    }

    if (first === undefined || first === "-h" || first === "--help") {
      process.stdout.write(HELP);
      return;
    }

    if (!Object.hasOwn(COMMANDS, first)) {
      throw new Error(`unknown command '${first}'. See 'crx --help'.`);
    }

    const command = COMMANDS[/** @type {keyof typeof COMMANDS} */ (first)];
    const { values, positionals } = parseArgs({
      args: rest,
      options: /** @type {import("node:util").ParseArgsOptionsConfig} */ (command.options),
      allowPositionals: true,
    });

    await command.run(positionals[0], /** @type {CommandOptions} */ (values));
  } catch (error) {
    process.stderr.write(`crx: ${/** @type {Error} */ (error).message}\n`);
    process.exitCode = 1;
  }
}

/**
 * @param {CommandOptions} options
 * @returns {2 | 3}
 */
function crxVersion(options) {
  return Number.parseInt(options["crx-version"] ?? "", 10) === 2 ? 2 : 3;
}

/**
 * Generates a new key file. CRX2 uses a PKCS#1 key, CRX3 a PKCS#8 key.
 *
 * @param {string} keyPath
 * @param {CommandOptions} options
 * @returns {Promise<void>}
 */
function generateKeyFile(keyPath, options) {
  const format = crxVersion(options) === 2 ? "pkcs1" : "pkcs8";
  return writeFile(keyPath, generatePrivateKey({ format }));
}

/**
 * @param {string | undefined} directory
 * @param {CommandOptions} options
 */
async function keygen(directory, options) {
  const keyPath = path.join(path.resolve(directory ?? ""), "key.pem");
  const exists = await access(keyPath).then(
    () => true,
    () => false,
  );

  if (exists && !options.force) {
    throw new Error("key.pem already exists in the given location.");
  }

  await generateKeyFile(keyPath, options);
}

/**
 * Reads the private key: `-p`, or `key.pem` next to the extension directory.
 * A missing key is an error: a new key would give another extension ID.
 *
 * @param {string} input Extension directory.
 * @param {CommandOptions} options
 * @returns {Promise<Buffer>}
 */
async function readPrivateKey(input, options) {
  const keyPath = options["private-key"]
    ? path.resolve(options["private-key"])
    : path.join(input, "..", "key.pem");

  try {
    return await readFile(keyPath);
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") {
      throw new Error(`private key not found: ${keyPath}. Create one with 'crx keygen'.`);
    }
    throw error;
  }
}

/**
 * Writes to stdout with `--stdout`, otherwise to the `-o` file or `defaultFile`.
 *
 * @param {Buffer} content
 * @param {CommandOptions} options
 * @param {string} defaultFile
 * @returns {Promise<void>}
 */
async function writeOutput(content, options, defaultFile) {
  if (options.stdout) {
    await new Promise((done) => process.stdout.write(content, done));
    return;
  }

  await writeFile(path.resolve(options.output || defaultFile), content);
}

/**
 * @param {string | undefined} directory
 * @param {CommandOptions} options
 */
async function pack(directory, options) {
  const input = path.resolve(directory ?? "");

  if (options.output && path.extname(options.output) !== ".crx") {
    throw new Error(
      `-o file is expected to have a \`.crx\` suffix: [${options.output}] was given.`,
    );
  }

  if (options["zip-output"] && path.extname(options["zip-output"]) !== ".zip") {
    throw new Error(
      `--zip-output file is expected to have a \`.zip\` suffix: [${options["zip-output"]}] was given.`,
    );
  }

  const crx = new ChromeExtension({
    rootDirectory: input,
    maxBuffer: options["max-buffer"] === undefined ? undefined : Number(options["max-buffer"]),
    version: crxVersion(options),
  });

  await crx.load();
  const contents = await crx.loadContents();

  if (options["zip-output"]) {
    await writeFile(path.resolve(options["zip-output"]), contents);
    return;
  }

  // The key is only needed to sign the package, not for --zip-output.
  crx.privateKey = await readPrivateKey(input, options);
  const crxBuffer = await crx.pack(contents);
  await writeOutput(crxBuffer, options, `${path.basename(process.cwd())}.crx`);
}

/**
 * @param {string | undefined} directory
 * @param {CommandOptions} options
 */
async function xml(directory, options) {
  const input = path.resolve(directory ?? "");

  if (!options.codebase) {
    throw new Error("--codebase is required for the xml command.");
  }

  if (options.output && path.extname(options.output) !== ".xml") {
    throw new Error(
      `-o file is expected to have a \`.xml\` suffix: [${options.output}] was given.`,
    );
  }

  const crx = new ChromeExtension({
    rootDirectory: input,
    codebase: options.codebase,
    version: crxVersion(options),
  });
  crx.privateKey = await readPrivateKey(input, options);
  await crx.load();

  await writeOutput(crx.generateUpdateXML(), options, "update.xml");
}

await main(process.argv.slice(2));
