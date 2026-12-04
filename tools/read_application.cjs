'use strict';

const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function readApplication() {
  return Array.from(read('index.html').matchAll(/<script src="(js\/[^"]+)"/g), match => read(match[1])).join('\n\n');
}

module.exports = { readApplication };
