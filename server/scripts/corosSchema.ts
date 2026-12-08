// Prints the live COROS tool schemas and a sample of activity data, so the
// course mapping in src/coros/mapper.ts can be checked against the real thing.
//
//   1. Connect a COROS account through the app (Settings → COROS → My account).
//   2. npm run coros:schema
import { loadConfig } from '../src/config.js';
import { CorosService } from '../src/coros/service.js';
import { Store } from '../src/store.js';

const cfg = loadConfig();
const store = await Store.open({ url: cfg.database.url, dir: cfg.database.dataDir, encryptionKey: cfg.database.encryptionKey });
const link = (await store.allCorosLinks()).find((l) => !process.env.APP_USER_ID || l.appUserId === process.env.APP_USER_ID);
if (!link) {
  console.error('No connected COROS account in the database');
  process.exit(1);
}
const coros = new CorosService(cfg, store, fetch, Date.now);
await coros.withMcp(link.appUserId, async (mcp) => {
  const tools = await mcp.listTools();
  console.log(`COROS offers ${tools.length} tools: ${tools.map((t) => t.name).join(', ')}\n`);
  for (const name of ['createScheduledWorkout', 'updateScheduledWorkout', 'querySportRecords', 'queryActivityLapData']) {
    const t = tools.find((x) => x.name === name);
    console.log(`── ${name} ──\n${JSON.stringify(t?.inputSchema ?? 'not offered', null, 2)}\n`);
  }
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10).replace(/-/g, '');
  const sample = await mcp.callTool('querySportRecords', { startDate: weekAgo, endDate: today, sportTypeCodes: [65535], limit: 3 });
  console.log('── querySportRecords sample ──\n' + JSON.stringify(sample, null, 2).slice(0, 4000));
});
await store.close();
