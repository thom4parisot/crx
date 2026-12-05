/// <reference types="node" />

export = ChromeExtension;

declare class ChromeExtension {
  constructor(attrs?: ChromeExtension.Options);

  appId: string | null;
  rootDirectory: string | string[];
  publicKey: Buffer | null;
  privateKey: Buffer | string | null;
  codebase: string | null;
  path: string | null;
  src: string;
  ignore: string[];
  version: ChromeExtension.CrxVersion;
  loaded: boolean;
  manifest: ChromeExtension.Manifest;

  /**
   * Packs the content of the extension in a crx file.
   */
  pack(contentsBuffer?: Buffer): Promise<Buffer>;

  /**
   * Loads the extension manifest, from a directory or a list of files.
   */
  load(path?: string | string[]): Promise<this>;

  /**
   * Generates the public key from `privateKey`.
   * DER (default) resolves to a Buffer, PEM resolves to a string.
   */
  generatePublicKey(format?: "der"): Promise<Buffer>;
  generatePublicKey(format: "pem"): Promise<string>;

  /**
   * Zips the extension files. `load()` must have been called first.
   */
  loadContents(): Promise<Buffer>;

  /**
   * Generates the extension ID from a public key (DER), a private key (PEM) or a path.
   * Without argument, uses `publicKey`, then `privateKey`.
   */
  generateAppId(keyOrPath?: Buffer | string): string;

  /**
   * Generates the update.xml file content. Requires `codebase`.
   */
  generateUpdateXML(): Buffer;
}

declare namespace ChromeExtension {
  /** CRX2 is deprecated: Chrome refuses it since version 73. */
  type CrxVersion = 2 | 3;

  interface Options {
    appId?: string | null;
    /** Extension directory, or list of files (including manifest.json). */
    rootDirectory?: string | string[];
    publicKey?: Buffer | null;
    /** PEM encoded private key. */
    privateKey?: Buffer | string | null;
    /** URL of the .crx file, used by `generateUpdateXML()`. */
    codebase?: string | null;
    path?: string | null;
    src?: string;
    /**
     * Patterns of files to leave out, defaults to `["*.crx"]`.
     * A pattern without "/" matches at any depth.
     * `*.pem`, `.git` and `node_modules` are always left out.
     */
    ignore?: string[];
    version?: CrxVersion;
    /** @deprecated has no effect */
    maxBuffer?: number;
  }

  interface Manifest {
    version: string;
    minimum_chrome_version?: string;
    [key: string]: unknown;
  }
}
