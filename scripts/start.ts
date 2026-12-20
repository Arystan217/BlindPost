import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from '../src/server/app.ts';
import { settings } from '../src/server/settings.ts';

process.umask(0o077);
const config = settings(process.env, process.argv[2]);
if (!existsSync(join(config.dist, 'index.html'))) {
  console.error('Run npm run build first.');
  process.exit(1);
}
const { app, store, secretPath } = await createApp(config);
const server = app.listen(config.port, config.host, () => {
  console.log(`BlindPost ${config.scope.mode} is listening on port ${config.port} (${config.origin})`);
  if (secretPath) console.log(`Local operator secret file: ${secretPath}`);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { server.close(() => { store.close(); process.exit(0); }); });
}
