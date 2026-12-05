# crx [![Node.js Unit Tests](https://github.com/thom4parisot/crx/actions/workflows/main.yml/badge.svg)](https://github.com/thom4parisot/crx/actions/workflows/main.yml)

> crx is a utility to **package Google Chrome extensions** via a _Node API_ and the _command line_. It is written **purely in JavaScript**, has **no dependencies** and **does not require OpenSSL**!

Packages are available to use `crx` with:

- _grunt_: [grunt-crx](https://npmjs.com/grunt-crx)
- _gulp_: [gulp-crx-pack](https://npmjs.com/gulp-crx-pack)
- _webpack_: [crx-webpack-plugin](https://npmjs.com/crx-webpack-plugin)

**Compatibility**: crx 6 is an ES module and requires `node>=26`. Use crx 5 for older Node versions.

## Migrating from crx 5

The API is unchanged:

- `import ChromeExtension from 'crx'` (ES modules) and `const ChromeExtension = require('crx')` (CommonJS) both return the `ChromeExtension` class.
- Node 26 or later is required.
- `generateAppId()` throws when given bytes that are not a key, instead of returning a meaningless ID. A public key in PEM is now supported.
- `generateAppId(path)` hashes the path the way Chrome does on the current platform: in UTF-16 on Windows (network paths included), in UTF-8 elsewhere.
- Zip archives are reproducible: files are sorted, and their date is set to 1980-01-01.
- `crx pack` no longer creates a private key, nor looks for one by default: create it once with `crx keygen`, keep it, and give it with `-p`.

## Install

```bash
$ npm install crx
```

## Module API

Asynchronous functions returns a native ECMAScript Promise.

```js
import fs from "node:fs/promises";
import path from "node:path";
import ChromeExtension from "crx";

const crx = new ChromeExtension({
  codebase: "http://localhost:8000/myExtension.crx",
  privateKey: await fs.readFile("./key.pem"),
});

await crx.load(path.resolve(import.meta.dirname, "./myExtension"));
const crxBuffer = await crx.pack();

await fs.writeFile("../update.xml", crx.generateUpdateXML());
await fs.writeFile("../myExtension.crx", crxBuffer);
```

### import ChromeExtension from "crx"

### crx = new ChromeExtension(attrs)

This module exports the `ChromeExtension` class as its default export, and `require("crx")` returns it as well. The constructor can take an optional attribute object, which is used to extend the instance.

```js
const crx = new ChromeExtension({
  // PEM encoded private key, used to sign the package
  privateKey: await fs.readFile("./key.pem"),

  // URL where the .crx file will be downloaded from by Chrome,
  // written in update.xml by `crx.generateUpdateXML()`.
  // Only needed if you host the extension yourself, with `update_url` in the manifest.
  codebase: "https://example.com/myExtension.crx",

  // Files left out of the package, defaults to ['*.crx'].
  // A pattern without "/" matches a file or directory name at any depth;
  // other patterns are relative to the extension root (e.g. 'src/tests/**').
  // `*.pem`, `.git` and `node_modules` are always left out.
  ignore: ["*.crx"],

  // CRX format version: ChromeExtension.CRX_V3 (default) or ChromeExtension.CRX_V2.
  // CRX2 is deprecated: Chrome refuses CRX2 packages since version 73.
  version: ChromeExtension.CRX_V3,

  // File system the extension is read from, shaped like `node:fs/promises` (the default).
  // Only `readFile()` and `glob()` are used, e.g. an in-memory `memfs.fs.promises`.
  fs,
});
```

TypeScript definitions are included, generated from the JSDoc comments of the source.

### crx.load(path|files)

Prepares the temporary workspace for the Chrome Extension located at `path` — which is expected to directly contain `manifest.json`.

```js
crx.load("/path/to/extension").then((crx) => {
  // ...
});
```

Alternatively, you can pass a list of files — the first `manifest.json` file to be found will be considered as the root of the application.

```js
crx.load(["/my/extension/manifest.json", "/my/extension/background.json"]).then((crx) => {
  // ...
});
```

### crx.pack()

Packs the Chrome Extension and resolves the promise with a Buffer containing the `.crx` file.

```js
crx
  .load("/path/to/extension")
  .then((crx) => crx.pack())
  .then((crxBuffer) => fs.writeFile("/tmp/foobar.crx", crxBuffer));
```

### crx.generateUpdateXML()

Returns a Buffer containing the update.xml file used for `autoupdate`, as specified for `update_url` in the manifest. In this case, the instance must have a property called `codebase`.

```js
const crx = new ChromeExtension({ ..., codebase: 'https://autoupdateserver.com/myFirstExtension.crx' });

crx.load('/path/to/extension')
  .then(crx => crx.pack())
  .then(crxBuffer => {
    // ...
    const xmlBuffer = crx.generateUpdateXML();
    return fs.writeFile('/foo/bar/update.xml', xmlBuffer);
  });
```

### crx.generatePublicKey(format?)

Resolves with the public key derived from `privateKey`: a DER Buffer by default, or a PEM string with `'pem'`.

```js
crx.generatePublicKey().then((publicKey) => {
  // `key` value of manifest.json, to keep the same extension ID when loaded unpacked
  const manifestKey = publicKey.toString("base64");
});

crx.generatePublicKey("pem").then((pem) => {
  // -----BEGIN PUBLIC KEY----- …
});
```

### crx.generateAppId(keyOrPath?)

Generates the application id (extension id) from a public key (DER or PEM), a private key (PEM) or a path (unpacked extension).
Without argument, it uses the `publicKey` attribute, then the `privateKey` attribute.

A path is hashed as Chrome does on the current platform: in UTF-16 with an uppercase drive letter on Windows, in UTF-8 elsewhere.

```js
new ChromeExtension().generateAppId("/path/to/ext"); // epgkjnfaepceeghkjflpimappmlalchn
new ChromeExtension().generateAppId(await fs.readFile("./key.pem"));
new ChromeExtension({ privateKey: await fs.readFile("./key.pem") }).generateAppId();
```

## CLI API

### crx pack [directory] -p private-key [-o file] [--stdout] [--zip-output file] [--crx-version number]

Pack the specified directory into a .crx package. If no directory is specified, the current working directory is used.

By default, the package is written to `<name of the current directory>.crx`, in the current directory.

Use the `-o` option to write the signed extension to another file.

Use the `--stdout` option to write the signed extension to stdout instead of a file.

Use the `--zip-output` option to write the unsigned extension to a file.

The `-p` option gives the private key, and is required: there is no default location. The key must exist, `crx pack` stops with an error otherwise. It is not needed with `--zip-output`.

Use the `--crx-version` option to specify which CRX format version to output. Can be either "2" or "3", defaults to "3". CRX2 is deprecated.

The `-b` option is deprecated and has no effect.

On error, a message is printed on stderr and the command exits with code 1.

### crx xml [directory] --codebase url -p private-key [-o file] [--stdout] [--crx-version number]

Write the `update.xml` file of the specified directory (or the current directory), to host the extension yourself: Chrome reads it from the `update_url` of the manifest. Only `manifest.json` is read; nothing is packed.

`--codebase` is required: it is the URL of the `.crx` file, written in the XML.

By default, the XML is written to `update.xml`, in the current directory. Use the `-o` option to write it to another file, or `--stdout` to write it to stdout.

The `-p` option is required, as for `crx pack`: the private key gives the extension ID written in the XML. `--crx-version` works as for `crx pack`.

### crx keygen [directory]

Generate a 2048-bit RSA private key within the directory (or the current directory). Keep this key: it defines the extension ID, and a lost key means a new extension.

Use the `--force` option to overwrite an existing private key located in the same given folder.

### crx --help

Show information about using this utility. `crx --version` prints the version.

## CLI example

Given the following directory structure:

```
└─┬ myFirstExtension
  ├── manifest.json
  └── icon.png
```

run this:

```bash
$ crx keygen
$ cd myFirstExtension
$ crx pack -p ../key.pem
```

to generate this:

```bash
├─┬ myFirstExtension
│ ├── manifest.json
│ ├── icon.png
│ └── myFirstExtension.crx
└── key.pem
```

You can also name the output file like this:

```bash
$ cd myFirstExtension
$ crx pack -p ../key.pem -o myFirstExtension.crx
```

to get the same results, or also pipe to the file manually like this.

```bash
$ cd myFirstExtension
$ crx pack -p ../key.pem --stdout > ../myFirstExtension.crx
```

The key can be stored anywhere, `-p` gives its location. So if you have this:

```
├─┬ myFirstExtension
│ ├── manifest.json
│ └── icon.png
└── myPrivateKey.pem
```

you can run this:

```bash
$ crx pack myFirstExtension -p myPrivateKey.pem -o myFirstExtension.crx
```

to sign your package without keeping the key in the directory.

# License

[MIT License](LICENSE).
