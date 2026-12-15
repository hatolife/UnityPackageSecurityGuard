'use strict';
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');

function bundle() {
  return read('index.html').replace('<script src="inventory.js"></script>',
    () => '<script>\n' + read('inventory.js') + '</script>');
}
module.exports = bundle;
if (require.main === module) {
  fs.writeFileSync('UnityPackageSecurityGuard.html', bundle(), {flag: 'wx'});
}
