import { createServer } from 'wxt';

const server = await createServer({
  mode: 'fixtures',
  webExt: { disabled: true },
  dev: { server: { host: '127.0.0.1', port: 4173, strictPort: true } },
});
await server.start();
await fetch('http://127.0.0.1:4173/tests/fixtures/player.tsx').catch(() => {});
