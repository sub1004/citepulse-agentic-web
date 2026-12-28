/**
 * Loads the official Apify SDK v3 (`apify`) when installed, or falls back cleanly
 * to a local `./storage/` file-backed Actor shim for zero-network offline dry runs.
 */

const fs = require('node:fs');
const path = require('node:path');

function createLocalFallbackActor(baseDir) {
  const storageRoot =
    baseDir ||
    process.env.APIFY_LOCAL_STORAGE_DIR ||
    path.resolve(process.cwd(), 'storage');
  const kvDir = path.join(storageRoot, 'key_value_stores', 'default');
  const datasetDir = path.join(storageRoot, 'datasets', 'default');
  let itemCounter = 0;

  return {
    isFallbackShim: true,
    async init() {
      fs.mkdirSync(kvDir, { recursive: true });
      fs.mkdirSync(datasetDir, { recursive: true });
    },
    async getInput() {
      const inputJsonPath = path.join(kvDir, 'INPUT.json');
      const inputRawPath = path.join(kvDir, 'INPUT');
      const target = fs.existsSync(inputJsonPath)
        ? inputJsonPath
        : fs.existsSync(inputRawPath)
          ? inputRawPath
          : null;
      if (!target) return {};
      return JSON.parse(fs.readFileSync(target, 'utf8'));
    },
    async pushData(items) {
      fs.mkdirSync(datasetDir, { recursive: true });
      const list = Array.isArray(items) ? items : [items];
      for (const row of list) {
        itemCounter++;
        const fileName = `${String(itemCounter).padStart(9, '0')}.json`;
        fs.writeFileSync(path.join(datasetDir, fileName), JSON.stringify(row, null, 2), 'utf8');
      }
    },
    async setValue(key, value, options = {}) {
      fs.mkdirSync(kvDir, { recursive: true });
      const contentType = (options.contentType || '').toLowerCase();
      if (Buffer.isBuffer(value)) {
        fs.writeFileSync(path.join(kvDir, key), value);
      } else if (typeof value === 'string') {
        const hasExt = /\.[a-z0-9]+$/i.test(key);
        const ext =
          !hasExt && contentType.includes('markdown')
            ? '.md'
            : !hasExt && contentType.includes('csv')
              ? '.csv'
              : !hasExt && contentType.includes('text/plain')
                ? '.txt'
                : '';
        fs.writeFileSync(path.join(kvDir, `${key}${ext}`), value, 'utf8');
      } else {
        const fileName = key.endsWith('.json') ? key : `${key}.json`;
        fs.writeFileSync(path.join(kvDir, fileName), JSON.stringify(value, null, 2), 'utf8');
      }
    },
    async charge() {
      return { chargedCount: 0, eventChargeLimitReached: false };
    },
    async exit() {}
  };
}

function resolveActorRuntime() {
  try {
    const { Actor } = require('apify');
    if (Actor && typeof Actor.init === 'function') {
      return Actor;
    }
  } catch {
    // Fallback to local ./storage shim when running in air-gapped environments
  }
  return createLocalFallbackActor();
}

module.exports = {
  resolveActorRuntime,
  createLocalFallbackActor
};
