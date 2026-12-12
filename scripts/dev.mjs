// Development: Vite dev server (renderer) + esbuild watch (main/preload) + Electron with restart on change.
import { spawn } from 'node:child_process';
import { existsSync, watch } from 'node:fs';
import { createServer } from 'vite';
import { context } from 'esbuild';
import electronPath from 'electron';

if (!existsSync('build/native/notalexa-helper')) {
  console.log('[dev] building native helper…');
  await new Promise((r) => spawn('bash', ['scripts/build-helper.sh'], { stdio: 'inherit' }).on('exit', r));
}

const server = await createServer({ configFile: 'vite.config.ts' });
await server.listen();
const url = `http://127.0.0.1:${server.config.server.port}`;

let child = null;
let restarting = false;
const startElectron = () => {
  child = spawn(electronPath, ['.'], { stdio: 'inherit', env: { ...process.env, VITE_DEV_SERVER_URL: url } });
  child.on('exit', (code) => {
    if (!restarting) { server.close(); process.exit(code ?? 0); }
  });
};
const restart = () => {
  if (!child) return startElectron();
  restarting = true;
  child.once('exit', () => { restarting = false; startElectron(); });
  child.kill('SIGTERM');
};

const common = { bundle: true, platform: 'node', target: 'node22', format: 'cjs', external: ['electron'], sourcemap: 'inline', logLevel: 'warning' };
let timer = null;
const plugin = { name: 'restart', setup(b) { b.onEnd((r) => { if (r.errors.length) return; clearTimeout(timer); timer = setTimeout(restart, 150); }); } };
for (const [entry, out] of [['electron/main.ts', 'dist-electron/main.js'], ['electron/preload.ts', 'dist-electron/preload.js']]) {
  const ctx = await context({ ...common, entryPoints: [entry], outfile: out, plugins: [plugin] });
  await ctx.watch();
}
process.on('SIGINT', () => { child?.kill(); process.exit(0); });
