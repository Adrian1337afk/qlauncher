// Where qlauncher keeps its data. Everything lives under Electron's userData folder
// (%APPDATA%\qlauncher on Windows) unless QLAUNCHER_HOME is set.
const path = require('path');
const { app } = require('electron');

const root = process.env.QLAUNCHER_HOME || app.getPath('userData');

module.exports = {
  root,
  instances: path.join(root, 'instances'),
  libraries: path.join(root, 'libraries'),
  assets: path.join(root, 'assets'),
  versions: path.join(root, 'versions'),
  java: path.join(root, 'java'),
  cache: path.join(root, 'cache'),
  settings: path.join(root, 'settings.json'),
  accounts: path.join(root, 'accounts.json'),
};
