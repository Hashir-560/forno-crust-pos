import { spawn } from 'node:child_process';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';
const VITE_URL = 'http://127.0.0.1:5173';

function runStep(cmd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: rootDir,
      stdio: 'inherit',
      shell: false,
    });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(' ')} exited with code ${code}`));
    });
  });
}

function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for Vite server at ${url}`));
        } else {
          setTimeout(check, 250);
        }
      });
      req.setTimeout(1000, () => {
        req.destroy();
      });
    };
    check();
  });
}

async function main() {
  const tscBin = path.join(rootDir, 'node_modules', 'typescript', 'bin', 'tsc');
  const viteBin = path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js');
  const electronExe = require('electron');

  console.log('[dev] Compiling Electron main & preload...');
  await runStep(process.execPath, [tscBin, '-p', 'electron/tsconfig.json']);

  console.log('[dev] Starting Vite dev server...');
  const viteProc = spawn(process.execPath, [viteBin], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: false,
  });

  const cleanup = () => {
    if (!viteProc.killed) {
      viteProc.kill();
    }
  };
  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(0);
  });

  await waitForServer(VITE_URL);
  console.log('[dev] Vite is ready. Launching Electron...');

  const electronEnv = {
    ...process.env,
    VITE_DEV_SERVER_URL: VITE_URL,
  };
  delete electronEnv.ELECTRON_RUN_AS_NODE;

  const electronProc = spawn(electronExe, ['.'], {
    cwd: rootDir,
    stdio: 'inherit',
    env: electronEnv,
    shell: false,
  });

  electronProc.on('exit', (code) => {
    cleanup();
    process.exit(code ?? 0);
  });

  if (isWin) {
    electronProc.on('error', (err) => {
      console.error('[dev] Failed to launch Electron:', err.message);
      cleanup();
      process.exit(1);
    });
  }
}

main().catch((err) => {
  console.error('[dev] Failed:', err.message);
  process.exit(1);
});
