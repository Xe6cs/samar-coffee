/* Backwards-compatible facade over the storage drivers in ./storage/.
   Existing modules keep requiring './storage' and calling storage(); new code
   can use the container contract (public/private/trash/staging). */
'use strict';

module.exports = require('./storage/index');
