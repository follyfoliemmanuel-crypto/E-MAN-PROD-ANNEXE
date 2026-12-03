// Lecture minimale de .env (sans dépendance) : les variables déjà définies ne sont jamais écrasées.
import { readFileSync, existsSync } from 'node:fs';

export function loadEnv(root) {
  for (const name of ['.env.local', '.env']) {
    const file = root + name;
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!m || process.env[m[1]] !== undefined) continue;
      process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
}
