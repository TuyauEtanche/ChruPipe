/**
 * The running version, e.g. "2.0.0", and the git commit it was built from.
 *
 * Versioning (X.Y.Z): X goes up for big features or changes in how the app
 * works, Y for smaller new features, Z for fixes. Bump "version" in
 * frontend/package.json (and backend/build.gradle.kts) and add a line to
 * CHANGELOG.md with each release.
 */
export const APP_VERSION: string = __APP_VERSION__
export const GIT_SHA: string = __GIT_SHA__

/** "v2.0.0" or "v2.0.0 · a1b2c3d" */
export const versionLabel = `v${APP_VERSION}${GIT_SHA ? ` · ${GIT_SHA}` : ''}`
