/**
 * TypeScript type definitions for crx
 * Package: https://github.com/thom4parisot/crx
 */

declare class ChromeExtension {
  /**
   * Application ID for the Chrome extension.
   * @default null
   */
  appId: string | null;

  /**
   * Root directory of the extension files.
   * @default ""
   */
  rootDirectory: string;

  /**
   * Public key for the extension.
   * @default null
   */
  publicKey: Buffer | string | null;

  /**
   * Private key for the extension.
   * @default null
   */
  privateKey: string | null;

  /**
   * Base URL for the extension in the update manifest.
   * @default null
   */
  codebase: string | null;

  /**
   * Path to the extension directory.
   * @default null
   */
  path: string | null;

  /**
   * Glob pattern for files to include in the extension.
   * @default "**"
   */
  src: string;

  /**
   * CRX format version (2 or 3).
   * @default 3
   */
  version: 2 | 3;

  /**
   * Whether the extension has been loaded.
   * @default false
   */
  loaded: boolean;

  /**
   * Manifest.json content.
   */
  manifest: {
    name: string;
    version: string;
    manifest_version: number;
    description?: string;
    icons?: Record<string, string>;
    minimum_chrome_version?: string;
    [key: string]: unknown;
  };

  /**
   * Creates a new ChromeExtension instance.
   * @param attrs - Optional configuration attributes
   */
  constructor(attrs?: Partial<ChromeExtensionAttrs>);

  /**
   * Packs the content of the extension in a crx file.
   * @param contentsBuffer - Optional buffer containing extension contents
   * @returns Promise resolving to Buffer with CRX file content
   */
  pack(contentsBuffer?: Buffer): Promise<Buffer>;

  /**
   * Loads extension manifest and copies its content to a workable path.
   * @param path - Optional path to the extension directory
   * @returns Promise resolving to this instance
   */
  load(path?: string): Promise<this>;

  /**
   * Generates a public key from the private key.
   * @returns Promise resolving to Buffer containing the public key
   */
  generatePublicKey(): Promise<Buffer>;

  /**
   * Loads extension contents as a zip archive.
   * @returns Promise resolving to Buffer containing zipped extension contents
   */
  loadContents(): Promise<Buffer>;

  /**
   * Generates an appId from the publicKey.
   * @param keyOrPath - Optional public key or path to public key file
   * @returns The generated 32-character application ID
   */
  generateAppId(keyOrPath?: Buffer | string): string;

  /**
   * Generates an update XML file from the extension content.
   * @returns Buffer containing the update XML
   */
  generateUpdateXML(): Buffer;
}

interface ChromeExtensionAttrs {
  appId: string | null;
  rootDirectory: string;
  publicKey: Buffer | string | null;
  privateKey: string | null;
  codebase: string | null;
  path: string | null;
  src: string;
  version: 2 | 3;
}

interface ChromeExtensionOptions {
  /**
   * Application ID for the Chrome extension.
   */
  appId?: string | null;

  /**
   * Root directory of the extension files.
   * @default ""
   */
  rootDirectory?: string;

  /**
   * Public key for the extension.
   */
  publicKey?: Buffer | string | null;

  /**
   * Private key for the extension.
   */
  privateKey?: string | null;

  /**
   * Base URL for the extension in the update manifest.
   */
  codebase?: string | null;

  /**
   * Path to the extension directory.
   */
  path?: string | null;

  /**
   * Glob pattern for files to include in the extension.
   * @default "**"
   */
  src?: string;

  /**
   * CRX format version (2 or 3).
   * @default 3
   */
  version?: 2 | 3;
}

export = ChromeExtension;
export as namespace CRX;
