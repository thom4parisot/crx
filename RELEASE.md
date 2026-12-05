# Releasing crx

Releases are published to npm by hand, by a maintainer with publish rights on the `crx` package and 2FA enabled.

## Branches and npm dist-tags

| Branch   | Series            | npm dist-tag |
|----------|-------------------|--------------|
| `master` | latest major      | `latest`     |
| `5.x`    | 5.x maintenance   | `latest-5`   |
| `4.x`    | 4.x maintenance   | `latest-4`   |

`npm publish` moves the `latest` dist-tag by default. **Always publish a maintenance release with `--tag`**, otherwise `npm install crx` installs an older major.
npm rejects dist-tags that read as semver ranges (`4.x`, `v4`), hence `latest-4`.

## Steps

Feature branches never change `version` in `package.json`: only `npm version` does, at release time.

1. Merge the release pull request.
2. In `CHANGELOG.md`, replace `(unreleased)` with the release date, and commit it.
3. From a clean checkout of the release branch:

   ```bash
   npm ci
   npm test
   npm pack --dry-run
   ```

   Check that the tarball only contains `src/`, `types.d.ts`, `README.md`, `LICENSE` and `package.json`.
4. Bump the version. This updates `package.json` and `package-lock.json`, commits, and creates the `vX.Y.Z` tag:

   ```bash
   npm version minor          # or patch, or major
   ```

5. Push the commit and the tag:

   ```bash
   git push origin HEAD --follow-tags
   ```

6. Publish:

   ```bash
   npm publish                # from master
   npm publish --tag latest-5 # from 5.x
   npm publish --tag latest-4 # from 4.x
   ```

7. Check the dist-tags:

   ```bash
   npm dist-tag ls crx
   ```

8. Create the GitHub release, with the `CHANGELOG.md` entry as notes:

   ```bash
   gh release create vX.Y.Z --title vX.Y.Z --notes-file <notes.md>
   ```

   Add `--latest=false` for a maintenance release.
9. After a new major, create its maintenance branch from the last tag of the previous major (e.g. `git branch 5.x v5.1.0`).
10. Close the issues and pull requests listed in the release notes.

## Automated publishing

Not set up. Publishing from CI (npm trusted publishing on tags) is possible, but several people can push tags on this repository. If it is set up, protect it with a GitHub environment that requires a maintainer's approval, and restrict who can create `v*` tags.
