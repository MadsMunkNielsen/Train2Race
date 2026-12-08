// Moves the draft server's JSON file into the database.
//
//   npm run db:import-json -- ./data/db.json
//
// Uses DATABASE_URL (Postgres) or DATA_DIR (embedded), like the server. Safe to run twice.
import { readFileSync } from 'node:fs';
import { loadConfig } from '../src/config.js';
import { importJsonData } from '../src/db/importJson.js';
import { Store } from '../src/store.js';

const file = process.argv[2] ?? process.env.DATA_FILE ?? './data/db.json';
const cfg = loadConfig();
const store = await Store.open({ url: cfg.database.url, dir: cfg.database.dataDir, encryptionKey: cfg.database.encryptionKey });
const counts = await importJsonData(store, JSON.parse(readFileSync(file, 'utf8')));
console.log(`Imported from ${file}:`, counts);
await store.close();
