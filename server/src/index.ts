import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { Store } from './store.js';

const cfg = loadConfig();
const store = await Store.open({ url: cfg.database.url, dir: cfg.database.dataDir, encryptionKey: cfg.database.encryptionKey });
const app = createApp({ cfg, store });

const server = app.listen(cfg.port, () => {
  console.log(`Train2Race server on :${cfg.port} (public ${cfg.publicBaseUrl})`);
  console.log(cfg.database.url ? 'Database: Postgres (DATABASE_URL)' : `Database: embedded Postgres in ${cfg.database.dataDir}`);
  if (!cfg.database.encryptionKey) console.log('TOKEN_ENCRYPTION_KEY is not set: watch tokens are stored unencrypted.');
  if (cfg.devLogin) console.log('DEV_LOGIN=1: sign-in without Apple is enabled. Do not use this in production.');
  if (!cfg.garmin.clientId) console.log('GARMIN_CLIENT_ID is not set: Garmin connect is disabled until it is.');
  console.log(`Apple sign-in accepts tokens for: ${cfg.apple.audiences.join(', ')}`);
  console.log(`Garmin redirect URL:   ${cfg.publicBaseUrl}/garmin/oauth/callback`);
  console.log(`Activity webhook:      ${cfg.publicBaseUrl}/garmin/webhooks/activities`);
  console.log(`Activity details hook: ${cfg.publicBaseUrl}/garmin/webhooks/activity-details`);
});

const stop = () => {
  server.close(() => void store.close().then(() => process.exit(0)));
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
