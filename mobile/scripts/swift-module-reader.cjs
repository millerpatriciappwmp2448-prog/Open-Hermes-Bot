const fs = require('node:fs');
const path = require('node:path');

const MODULES_ROOT = path.join(__dirname, '..', 'modules');

function listSwiftFiles(moduleName) {
  const srcRoot = path.join(MODULES_ROOT, moduleName, 'Sources');
  if (!fs.existsSync(srcRoot)) return [];
  const results = [];
  const walk = dir => {
    const entries = fs.readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.swift')) {
        results.push(fullPath);
      }
    }
  };
  walk(srcRoot);
  return results;
}

function readSwiftModule(moduleName) {
  const files = listSwiftFiles(moduleName);
  return files
    .map(filePath => `// === ${path.relative(MODULES_ROOT, filePath).replace(/\\/g, '/')} ===\n${fs.readFileSync(filePath, 'utf8')}`)
    .join('\n\n');
}

function readSwiftFile(moduleName, relPath) {
  return fs.readFileSync(path.join(MODULES_ROOT, moduleName, 'Sources', relPath), 'utf8');
}

module.exports = {
  MODULES_ROOT,
  listSwiftFiles,
  readSwiftModule,
  readSwiftFile,
};
