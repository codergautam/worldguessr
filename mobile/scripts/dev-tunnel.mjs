// Test the dev build on a phone from any network.
//
// Opens Cloudflare quick tunnels to the local stack (`pnpm dev` at the repo
// root), then starts Expo with --tunnel and the app pointed at them. Nothing in
// .env.local changes: a variable set here wins over the file.
//
//   node mobile/scripts/dev-tunnel.mjs      (or: npm run start:tunnel:local)
//
// Needs cloudflared on PATH. The tunnel addresses are public while this runs
// and are new on every run. Ctrl+C stops everything.
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// next dev, server.js (api), ws/ws.js, authServer.js
const PORTS = [3000, 3001, 3002, 3004];
const mobileDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const children = [];
process.on('exit', () => children.forEach((child) => child.kill()));
// Ctrl+C goes to Expo, which shuts down cleanly; its exit ends this script.
process.on('SIGINT', () => {});

const listening = (port) => new Promise((resolve) => {
  const socket = net.connect(port, '127.0.0.1');
  socket.once('connect', () => { socket.destroy(); resolve(true); });
  socket.once('error', () => resolve(false));
});

// 127.0.0.1, not localhost: ws.js listens on IPv4 only. The empty --config
// keeps a config.yml in ~/.cloudflared out of it: its ingress rules replace
// --url, and every request then gets a 404. http2, not the default QUIC: a
// network that drops UDP loses a QUIC tunnel after a while, and Cloudflare
// then deletes its address.
const tunnel = (port) => new Promise((resolve, reject) => {
  const cloudflared = spawn('cloudflared', ['tunnel', '--config', os.devNull, '--protocol', 'http2', '--url', `http://127.0.0.1:${port}`]);
  children.push(cloudflared);
  let log = '';
  cloudflared.stderr.on('data', (chunk) => {
    log += chunk;
    const url = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(log);
    if (url) resolve(url[0]);
  });
  cloudflared.once('exit', () => reject(new Error(`The tunnel for port ${port} stopped.\n${log}`)));
});

// Cloudflare refuses quick tunnels that are asked for too fast, so they open
// one at a time, and a refused one is tried again.
async function openTunnel(port) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await tunnel(port);
    } catch (error) {
      if (attempt === 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
}

async function main() {
  for (const port of PORTS) {
    if (!(await listening(port))) {
      throw new Error(`Nothing is listening on port ${port}. Start the local stack first: pnpm dev (repo root).`);
    }
  }
  if (spawnSync('cloudflared', ['--version']).error) {
    throw new Error('cloudflared is not on PATH. Install it: winget install Cloudflare.cloudflared');
  }
  const urls = [];
  for (const port of PORTS) {
    console.log(`Opening a tunnel to port ${port}...`);
    urls.push(await openTunnel(port));
  }
  const [embed, api, ws, auth] = urls;
  const env = {
    EXPO_PUBLIC_EMBED_URL: embed,
    EXPO_PUBLIC_API_URL: api,
    EXPO_PUBLIC_WS_URL: `${ws.replace('https://', 'wss://')}/wg`,
    EXPO_PUBLIC_AUTH_URL: auth,
  };
  console.log('Local backend tunnels:');
  Object.entries(env).forEach(([name, url]) => console.log(`  ${name}=${url}`));

  const expo = spawn('npx expo start --tunnel', {
    cwd: mobileDir,
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, ...env },
  });
  expo.once('exit', (code) => process.exit(code ?? 0));
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
