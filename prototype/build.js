'use strict';
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
const output = read('index.html').replace('<script src="inventory.js"></script>',
  () => '<script>\n' + read('inventory.js') + '</script>');
fs.writeFileSync('UnityPackageSecurityGuard.html', output, {flag: 'wx'});
