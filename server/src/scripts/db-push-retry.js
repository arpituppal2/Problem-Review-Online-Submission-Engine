import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const prismaCli = fileURLToPath(new URL('../../node_modules/prisma/build/index.js', import.meta.url));

const attempts = Number(process.env.DB_BOOT_ATTEMPTS || 8);
const delayMs = Number(process.env.DB_BOOT_DELAY_MS || 2500);
const retryable = /P1001|Can't reach database server|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/i;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

for (let attempt = 1; attempt <= attempts; attempt += 1) {
  const result = spawnSync(process.execPath, [prismaCli, 'db', 'push', '--accept-data-loss'], {
    stdio: 'pipe',
    encoding: 'utf8',
  });

  if (result.status === 0) {
    process.stdout.write(result.stdout || '');
    process.exit(0);
  }

  const output = `${result.stdout || ''}\n${result.stderr || ''}`;
  process.stderr.write(output);
  if (!retryable.test(output) || attempt === attempts) {
    process.exit(result.status || 1);
  }

  console.warn(
    `Prisma db push could not reach the database (${attempt}/${attempts}); retrying in ${delayMs}ms.`
  );
  await sleep(delayMs);
}
