/** The version, taken from package.json at build time. */

import pkg from '../package.json' with { type: 'json' };

/** Version of this package, such as `0.1.0`. */
export const VERSION: string = pkg.version;
