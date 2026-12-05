import path from "node:path";

/**
 * @typedef {object} ResolvedPath
 * @property {string} path Absolute path of the extension root directory.
 * @property {string} src Glob pattern of the files to pack, relative to `path`.
 */

/**
 * Resolves the extension root directory and the files to pack, from a
 * directory or a list of files (which must include `manifest.json`).
 *
 * @param {unknown} pathOrFiles
 * @returns {Promise<ResolvedPath>}
 */
export default async function resolve(pathOrFiles) {
  if (typeof pathOrFiles === "string") {
    return { path: path.resolve(pathOrFiles), src: "**" };
  }

  if (Array.isArray(pathOrFiles)) {
    const manifestFile = pathOrFiles.find((f) => path.basename(f) === "manifest.json");

    if (!manifestFile) {
      throw new Error("Unable to locate a manifest file in your list of files.");
    }

    const manifestDir = path.dirname(manifestFile);

    return {
      path: path.resolve(manifestDir),
      src: `{${pathOrFiles
        .map((f) => path.relative(manifestDir, f).split(path.sep).join("/"))
        .join(",")}}`,
    };
  }

  throw new Error("load path is none of a folder location nor a list of files to pack");
}
