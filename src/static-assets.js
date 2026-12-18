'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const assets = ['css/style.css', 'js/main.js', 'js/track.js'];

function fingerprintedAssets(root) {
  return Object.fromEntries(assets.map(file => {
    const bytes = fs.readFileSync(path.join(root, 'public', 'assets', file));
    const hash = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    return [file, `/assets/versioned/${hash}/${file}`];
  }));
}

module.exports = { fingerprintedAssets };
