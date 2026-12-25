/** The version, which the build takes from package.json. */

declare const __VERSION__: string | undefined;

/**
 * Version of this package, such as `0.1.0`. The build puts in only this value, not the whole
 * package.json, so that updating a development tool does not change the published bundle.
 */
export const VERSION: string = typeof __VERSION__ === 'undefined' ? '0.0.0-dev' : __VERSION__;
