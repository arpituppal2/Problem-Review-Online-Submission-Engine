// Focused proof for the hard compile ceiling (plan §7.5): a hung Tectonic is
// killed with its whole process group, the request rejects, and the sandbox is
// removed. The fake engine is a shell script that starts a sleeping child, so
// killing only the parent would leave the child alive and fail this test.
import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const savedEnv = {
  TECTONIC_BIN: process.env.TECTONIC_BIN,
  COMPILE_TIMEOUT_MS: process.env.COMPILE_TIMEOUT_MS,
  TECTONIC_USER: process.env.TECTONIC_USER,
  TMPDIR: process.env.TMPDIR,
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prose-fake-tectonic-'));
const sandboxRoot = path.join(root, 'tmp');
fs.mkdirSync(sandboxRoot);
const bin = path.join(root, 'tectonic');
const childPidFile = path.join(root, 'child.pid');
fs.writeFileSync(
  bin,
  `#!/bin/sh\nsleep 60 &\necho $! > "${childPidFile}"\nwait\n`
);
fs.chmodSync(bin, 0o755);

process.env.TECTONIC_BIN = bin;
process.env.COMPILE_TIMEOUT_MS = '250';
process.env.TECTONIC_USER = '';
process.env.TMPDIR = sandboxRoot;

const { compileLatex } = await import('../routes/texCompile.js');

const readChildPid = async () => {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (fs.existsSync(childPidFile)) {
      const pid = Number(fs.readFileSync(childPidFile, 'utf8'));
      if (pid > 0) return pid;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return null;
};

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

afterAll(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(root, { recursive: true, force: true });
});

describe('compile hard ceiling', () => {
  it('kills the process group, rejects, and removes the sandbox', async () => {
    const started = Date.now();
    await expect(
      compileLatex('\\documentclass{article}\\begin{document}hang\\end{document}')
    ).rejects.toBeTruthy();
    expect(Date.now() - started).toBeLessThan(5000);

    const childPid = await readChildPid();
    expect(childPid).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(alive(childPid)).toBe(false);

    expect(fs.readdirSync(sandboxRoot)).toEqual([]);
  });
});
