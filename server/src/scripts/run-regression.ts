import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';

const SERVER_DIR = process.cwd();
const HEALTH_URL = 'http://127.0.0.1:5000/api/health';

function runScript(scriptRelPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    console.log(`\n▶ Running ${scriptRelPath}...`);
    const tsxCli = path.resolve(SERVER_DIR, 'node_modules/tsx/dist/cli.mjs');
    const child = spawn(
      process.execPath,
      [tsxCli, scriptRelPath],
      { cwd: SERVER_DIR, stdio: 'inherit' }
    );
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${scriptRelPath} exited with code ${code}`));
    });
    child.on('error', reject);
  });
}

async function isServerHealthy(): Promise<boolean> {
  try {
    const res = await fetch(HEALTH_URL);
    return res.ok;
  } catch {
    return false;
  }
}

async function waitForHealth(timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isServerHealthy()) return;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error('Timed out waiting for built BankIQ server on http://127.0.0.1:5000/api/health');
}

async function run() {
  console.log('=== BankIQ Full Deterministic Regression Suite ===');

  // 1. Offline unit tests
  await runScript('src/scripts/test-chunker.ts');
  await runScript('src/scripts/test-unit.ts');
  await runScript('../client/tests/lib.test.ts');

  // 2. Database connectivity, schema & privilege audit
  await runScript('src/scripts/test-db-connection.ts');
  await runScript('src/scripts/test-database-audit.ts');

  // 3. Live API, concurrency, security & integration checks against built server
  const alreadyRunning = await isServerHealthy();
  let serverProc: ChildProcess | null = null;

  if (!alreadyRunning) {
    const distEntry = path.resolve(SERVER_DIR, 'dist/index.js');
    if (!fs.existsSync(distEntry)) {
      throw new Error('server/dist/index.js not found. Run `npm run build` before `npm run test:regression`.');
    }
    console.log('\n▶ Starting temporary built BankIQ server on port 5000...');
    serverProc = spawn(process.execPath, [distEntry], {
      cwd: SERVER_DIR,
      stdio: 'pipe',
    });
    serverProc.stderr?.on('data', (chunk) => process.stderr.write(chunk));
    await waitForHealth();
  } else {
    console.log('\n▶ Reusing running BankIQ server on http://127.0.0.1:5000');
  }

  try {
    await runScript('src/scripts/test-integration-features.ts');
    await runScript('src/scripts/test-backend-audit.ts');
  } finally {
    if (serverProc && !serverProc.killed) {
      serverProc.kill('SIGTERM');
    }
  }

  console.log('\n🎉 BankIQ regression suite passed cleanly!');
}

run().catch((err) => {
  console.error('\n❌ Regression suite failed:', err);
  process.exit(1);
});
