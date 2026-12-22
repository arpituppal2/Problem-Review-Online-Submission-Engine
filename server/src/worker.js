/**
 * PROSE worker process (PROSE_ROLE=worker).
 * Polls the Postgres Job queue, re-queues stuck work, serves GET /health.
 *
 * Local:
 *   cd server && PROSE_ROLE=worker npm start
 * Compose / Railway: same image as api with PROSE_ROLE=worker.
 */
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import dotenv from 'dotenv';
import prisma from './lib/db.js';
import { claimNextJob, completeJob, failJob, processJob, queueStats, requeueStuckJobs } from './lib/jobs.js';
import { startContinuousEloRecalibrationWorker } from './lib/continuousEloWorker.js';

dotenv.config();

const PORT = Number(process.env.PORT || 5000);
const HOST = process.env.HOST || '0.0.0.0';
const POLL_MS = Number(process.env.PROSE_WORKER_POLL_MS || 2000);
const STUCK_INTERVAL_MS = 60_000;
const workerId = process.env.PROSE_WORKER_ID || `worker-${randomUUID().slice(0, 8)}`;

let stopping = false;
let pollTimer = null;
let stuckTimer = null;

const healthServer = http.createServer(async (req, res) => {
  if (req.url === '/health' || req.url === '/health/db') {
    try {
      await prisma.$queryRaw`SELECT 1`;
      const queue = await queueStats().catch(() => null);
      const body = JSON.stringify({
        status: 'ok',
        role: 'worker',
        workerId,
        queue,
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(body);
    } catch {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'error', error: 'database_unreachable', role: 'worker' }));
    }
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'not_found' }));
});

async function pollOnce() {
  if (stopping) return;
  try {
    const job = await claimNextJob(workerId);
    if (!job) return;
    console.log(`[worker ${workerId}] claimed ${job.kind} ${job.id}`);
    try {
      const result = await processJob(job);
      await completeJob(job.id, result, { lockedBy: workerId, attempts: job.attempts });
      console.log(`[worker ${workerId}] done ${job.id}`);
    } catch (err) {
      await failJob(job.id, err, job.attempts, { lockedBy: workerId });
      console.error(`[worker ${workerId}] failed ${job.id}:`, err?.message || err);
    }
  } catch (err) {
    // Table missing (pre-migrate) or DB blip — log and keep looping.
    console.warn(`[worker ${workerId}] poll error:`, err?.message || err);
  }
}

function schedulePoll() {
  if (stopping) return;
  pollTimer = setTimeout(async () => {
    await pollOnce();
    schedulePoll();
  }, POLL_MS);
  if (typeof pollTimer.unref === 'function') pollTimer.unref();
}

async function start() {
  console.log(`[worker ${workerId}] starting on ${HOST}:${PORT} (poll ${POLL_MS}ms)`);
  healthServer.listen(PORT, HOST, () => {
    console.log(`[worker ${workerId}] health on http://${HOST}:${PORT}/health`);
  });

  try {
    const n = await requeueStuckJobs();
    if (n) console.log(`[worker ${workerId}] re-queued ${n} stuck job(s)`);
  } catch (err) {
    console.warn(`[worker ${workerId}] stuck requeue skipped:`, err?.message || err);
  }

  stuckTimer = setInterval(() => {
    requeueStuckJobs().catch((err) => {
      console.warn(`[worker ${workerId}] stuck requeue:`, err?.message || err);
    });
  }, STUCK_INTERVAL_MS);
  if (typeof stuckTimer.unref === 'function') stuckTimer.unref();

  schedulePoll();
  try {
    startContinuousEloRecalibrationWorker(prisma);
  } catch (err) {
    console.warn(`[worker ${workerId}] continuous ELO worker failed to start:`, err?.message || err);
  }
}

async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`[worker ${workerId}] ${signal} — shutting down`);
  if (pollTimer) clearTimeout(pollTimer);
  if (stuckTimer) clearInterval(stuckTimer);
  await new Promise((resolve) => healthServer.close(() => resolve()));
  try {
    await prisma.$disconnect();
  } catch {
    /* ignore */
  }
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

start().catch((err) => {
  console.error('[worker] fatal:', err);
  process.exit(1);
});
