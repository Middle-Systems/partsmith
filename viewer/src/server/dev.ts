// Dev runner: runs the server with --dev and restarts it when server or shared code changes.
// (`node --watch` relies on native file events, which bind mounts from Windows/macOS hosts
// don't deliver; this polls unless VIEWER_WATCH=native.)
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { watch } from 'chokidar';

const dir = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const main = dir('./main.ts');
let child: ChildProcess | undefined;
let timer: NodeJS.Timeout | undefined;

function start() {
  child = spawn(process.execPath, [main, '--dev', ...process.argv.slice(2)], { stdio: 'inherit' });
}

function restart(path: string) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    console.log(`[dev] ${path} changed, restarting`);
    const old = child;
    if (!old || old.exitCode !== null || old.signalCode !== null) return start();
    old.once('exit', start);
    old.kill('SIGTERM');
  }, 200);
}

const polling = (process.env.VIEWER_WATCH ?? 'polling') === 'polling';
watch([dir('.'), dir('../shared')], {
  ignoreInitial: true,
  backend: polling ? 'polling' : 'auto',
  pollingInterval: 500,
  ignored: (p: string) => /\.test\.ts$/.test(p),
}).on('all', (_event, path) => restart(path));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    child?.kill(signal);
    process.exit(0);
  });
}
start();
