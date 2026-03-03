// Type definitions for crx
// Project: https://github.com/oncletom/crx

/// <reference types="node" />

export interface ChromeExtensionOptions {
  appId?: string | null;
  rootDirectory?: string;
  publicKey?: Buffer | string | null;
  privateKey?: string | null;
  codebase?: string | null;
  path?: string | null;
  src?: string;
  version?: 2 | 3;
}

export interface ChromeExtensionManifest {
  manifest_version: number;
  name: string;
  version: string;
  description?: string;
  icons?: Record<string, string>;
  permissions?: string[];
  [key: string]: unknown;
}

export class ChromeExtension {
  constructor(attrs?: ChromeExtensionOptions);

  loaded: boolean;
  appId: string | null;
  rootDirectory: string;
  publicKey: Buffer | null;
  privateKey: string | null;
  codebase: string | null;
  path: string | null;
  src: string;
  version: 2 | 3;
  manifest: ChromeExtensionManifest;

  /**
   * Loads extension manifest and copies its content to a workable path.
   * @param path Optional path to the extension root directory
   * @returns Promise resolving to this ChromeExtension instance
   */
  load(path?: string): Promise<ChromeExtension>;

  /**
   * Packs the content of the extension in a crx file.
   * @param contentsBuffer Optional buffer containing extension contents
   * @returns Promise resolving to Buffer containing the CRX data
   */
  pack(contentsBuffer?: Buffer): Promise<Buffer>;

  /**
   * Generates a public key from the private key.
   * @returns Promise resolving to Buffer containing the public key
   */
  generatePublicKey(): Promise<Buffer>;

  /**
   * Loads the contents of the extension as a zip archive.
   * @returns Promise resolving to Buffer containing the zip data
   */
  loadContents(): Promise<Buffer>;

  /**
   * Generates an appId from the publicKey.
   * @param keyOrPath Optional public key (Buffer or string) or path to public key file
   * @returns String containing the generated app ID
   */
  generateAppId(keyOrPath?: Buffer | string): string;

  /**
   * Generates an updateXML file from the extension content.
   * @returns Buffer containing the update XML
   */
  generateUpdateXML(): Buffer;
}

export default ChromeExtension;
