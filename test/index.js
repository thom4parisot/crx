/* global require, __dirname, Buffer */
'use strict';

var fs = require("fs");
var os = require("os");
var path = require("path");
var test = require("tape");
var Zip = require("adm-zip");
var ChromeExtension = require("../");
var join = require("path").join;
var privateKey = fs.readFileSync(join(__dirname, "key.pem"));
var updateXml2 = fs.readFileSync(join(__dirname, "expectations", "updateCRX2.xml"));
var updateXml3 = fs.readFileSync(join(__dirname, "expectations", "updateCRX3.xml"));
var updateXmlCustom = fs.readFileSync(join(__dirname, "expectations", "updateProdVersionMin.xml"));

function newCrx(opts){
  return new ChromeExtension(Object.assign({
    privateKey: privateKey,
    path: '/tmp',
    codebase: "http://localhost:8000/myFirstExtension.crx",
    rootDirectory: join(__dirname, "myFirstExtension")
  }, opts));
}

const TESTS = {};

TESTS.ChromeExtension = function(t, opts){
  t.plan(2);

  t.throws(() => ChromeExtension({}));
  t.ok(newCrx(opts));
};


TESTS.load = function(t, opts){
  t.plan(6);

  newCrx(opts).load().then(t.pass);

  // Test relative path
  newCrx().load("./test/myFirstExtension").then(function(crx){
    t.ok(crx);
  }).catch(t.error.bind(t));

  // Test absolute path
  newCrx().load(join(__dirname, "myFirstExtension")).then(function(crx){
    t.ok(crx);
  }).catch(t.error.bind(t));

  // Test list of files
  var fileList = [
    'test/myFirstExtension/manifest.json',
    'test/myFirstExtension/icon.png',
  ];

  newCrx(opts).load(fileList).then(function(crx){
    t.ok(crx);
  });

  var fileList = [
    'test/myFirstExtension/icon.png'
  ];

  newCrx(opts).load(fileList).catch(function(err){
    t.ok(err);
  });

  newCrx(opts).load(Buffer.from('')).catch(function(err){
    t.ok(err);
  })
};

TESTS.pack = function(t, opts){
  t.plan(1);

  var crx = newCrx(opts);
  crx.pack().then(function(packageData){
    t.ok(packageData instanceof Buffer);
  })
  .catch(t.error.bind(t));
};

TESTS.writeFile = function(t, opts){
  t.plan(1);

  var crx = newCrx(opts);

  t.throws(() => crx.writeFile('/tmp/crx'));
};

TESTS.loadContents = function(t, opts){
  t.plan(3);

  newCrx(opts).loadContents().catch(function(err){
    t.ok(err instanceof Error);
  });

  var crx = newCrx(opts);

  crx.load().then(function(){
    return crx.loadContents();
  })
  .then(function(contentsBuffer){
    t.ok(contentsBuffer instanceof Buffer);

    return contentsBuffer;
  })
  .then(function(packageData){
    var entries = new Zip(packageData)
    .getEntries()
    .map(function(entry){
      return entry.entryName;
    })
    .sort(function(a, b){
      return a.localeCompare(b);
    });

    t.deepEqual(entries, ['icon.png', 'manifest.json']);

    return packageData;
  })
  .catch(t.error.bind(t));
};


function zipEntries(packageData){
  return new Zip(packageData)
    .getEntries()
    .map(entry => entry.entryName)
    .filter(name => name.slice(-1) !== "/")
    .sort((a, b) => a.localeCompare(b));
}

TESTS.ignore = function(t, opts){
  t.plan(2);

  // nested files that must be left out by default
  var root = fs.mkdtempSync(join(os.tmpdir(), "crx-ignore-"));
  [
    "manifest.json",
    "a.crx",
    "key.pem",
    "sub/ok.js",
    "sub/key.pem",
    "sub/b.crx",
    "sub/.git/HEAD",
    "node_modules/foo/index.js",
    "sub/node_modules/bar/index.js",
    "lib/vendor/x.js",
  ].forEach(function(file){
    var filePath = join(root, file);
    fs.mkdirSync(path.dirname(filePath), {recursive: true});
    fs.writeFileSync(filePath, file === "manifest.json" ? JSON.stringify({version: "1.0"}) : "x");
  });

  var crx = newCrx(Object.assign({rootDirectory: root}, opts));

  crx.load()
    .then(() => crx.loadContents())
    .then(function(packageData){
      t.deepEqual(zipEntries(packageData), ["lib/vendor/x.js", "manifest.json", "sub/ok.js"]);
    })
    .catch(t.error.bind(t));

  // custom list: keeps .crx and node_modules, still drops keys
  var custom = newCrx(Object.assign({rootDirectory: root, ignore: ["lib/vendor/**"]}, opts));

  custom.load()
    .then(() => custom.loadContents())
    .then(function(packageData){
      t.deepEqual(zipEntries(packageData), [
        "a.crx",
        "manifest.json",
        "node_modules/foo/index.js",
        "sub/b.crx",
        "sub/node_modules/bar/index.js",
        "sub/ok.js",
      ]);
    })
    .catch(t.error.bind(t));
};

TESTS.generateUpdateXML = function(t, opts){
  t.plan(3);

  t.throws(() => new ChromeExtension({}).generateUpdateXML(), 'No URL provided for update.xml');

  var crx = newCrx(opts);
  var expected = crx.version === 2 ? updateXml2 : updateXml3; 

  crx.pack().then(function(){
    var xmlBuffer = crx.generateUpdateXML();

    t.equals(xmlBuffer.toString(), expected.toString());
  })
  .catch(t.error.bind(t));

  var crxCustom = newCrx(opts);
  crxCustom.load().then(() => {
    crxCustom.manifest.minimum_chrome_version = '99.99.99-crxtest';
    crxCustom.pack().then(function(){
      var xmlBuffer = crxCustom.generateUpdateXML();

      t.equals(xmlBuffer.toString(), updateXmlCustom.toString());
    })
    .catch(t.error.bind(t));
  });
};

TESTS.generatePublicKey = function(t, opts) {
  t.plan(4);

  var crx = newCrx(opts);
  crx.privateKey = null;

  crx.generatePublicKey().catch(function(err){
    t.ok(err instanceof Error);
    t.ok(/privateKey option has not been defined/.test(err.message));
  });

  newCrx(opts).generatePublicKey().then(function(publicKey){
    t.equals(publicKey.length, 162);
  });

  newCrx(opts).generatePublicKey("pem").then(function(publicKey){
    t.equals(publicKey, fs.readFileSync(join(__dirname, "expectations", "public-key.pem"), "utf8").trim());
  });
};

TESTS.generateAppId = function(t, opts) {
  t.plan(7);

  t.throws(function() { newCrx(Object.assign({}, opts, {privateKey: null})).generateAppId(); }, /Public key is neither set, nor given/);

  var crx = newCrx(opts)

  // from Private Key (given, or set on the instance)
  t.equals(crx.generateAppId(privateKey), 'eoilidhiokfphdhpmhoaengdkehanjif');
  t.equals(crx.generateAppId(privateKey.toString()), 'eoilidhiokfphdhpmhoaengdkehanjif');
  t.equals(crx.generateAppId(), 'eoilidhiokfphdhpmhoaengdkehanjif');

  // from Public Key
  crx.generatePublicKey().then(function(publicKey){
    t.equals(crx.generateAppId(publicKey), 'eoilidhiokfphdhpmhoaengdkehanjif');
  })
  .catch(t.error.bind(t));

  // from Linux Path
  t.equals(crx.generateAppId('/usr/local/extension'), 'ioglhmppkolgcgoonkfdbjkcedfjhbcd');

  // from Windows Path
  t.equals(crx.generateAppId('c:\\a'), 'igchicfaapedlfgmepccnpolhajaphik');
};

TESTS["end to end"] = function (t, opts) {
  var crx = newCrx(opts);

  crx.load()
    .then(function(crx) {
      return crx.pack();
    })
    .then(function(crxBuffer) {
      fs.writeFile('build.crx', crxBuffer, t.error);
      fs.writeFile('update.xml', crx.generateUpdateXML(), t.error);
    })
    .then(t.end);
};

test("deprecation warnings", function(t){
  var warnings = [];
  var onWarning = w => warnings.push(w.code);

  process.on("warning", onWarning);

  new ChromeExtension({version: 2});
  new ChromeExtension({version: 2});
  new ChromeExtension({maxBuffer: 1000});
  new ChromeExtension({maxBuffer: undefined, version: 3});

  // warnings are emitted on next tick
  setImmediate(function(){
    process.removeListener("warning", onWarning);
    t.deepEqual(warnings, ["CRX_DEP_CRX2", "CRX_DEP_MAXBUFFER"], "each warning emitted once");
    t.end();
  });
});

// Setup list of different configurations to test
// Each key is the test name prefix.
// Each value is an options obect to be passed to test implementation.
const TEST_OPTIONS = {
  "": undefined, // use defaults
  v2: {version: 2},
  v3: {version: 3}
};

// Run whole list of tests for each of the configurations
Reflect.ownKeys(TEST_OPTIONS).forEach(key => {
  for (const name in TESTS) {
    test(`${key}: ${name}`, t => TESTS[name](t, TEST_OPTIONS[key]));
  }
});
