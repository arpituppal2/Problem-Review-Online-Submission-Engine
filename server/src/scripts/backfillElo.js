/**
 * PROSE AI Two-Pass ELO Backfill CLI
 *
 * Requirements:
 * 1. Pass 1: Calibrate and assign every problem one at a time using AI.
 * 2. Pass 2: Calibrate and assign every single person one at a time.
 *
 * Usage:
 *   node server/src/scripts/backfillElo.js [--dry-run] [--demo] [--org=<id>]
 */

import { executeTwoPassEloBackfill } from '../lib/backfillEloEngine.js';
import {
  DEMO_PROBLEMS,
  DEMO_ARCHIVED,
  DEMO_HALL_OF_FAME,
  DEMO_USERS,
  DEMO_USER,
} from '../lib/demoData.js';

const isDryRun = process.argv.includes('--dry-run');
const forceDemo = process.argv.includes('--demo');
const orgArg = process.argv.find((a) => a.startsWith('--org='));
const targetOrgId = orgArg ? orgArg.split('=')[1] : null;

async function run() {
  let inMemoryState = null;

  if (forceDemo) {
    inMemoryState = {
      problems: { current: JSON.parse(JSON.stringify(DEMO_PROBLEMS)) },
      archived: { current: JSON.parse(JSON.stringify(DEMO_ARCHIVED)) },
      hall: { current: JSON.parse(JSON.stringify(DEMO_HALL_OF_FAME)) },
      users: { current: JSON.parse(JSON.stringify(DEMO_USERS)).concat([JSON.parse(JSON.stringify(DEMO_USER))]) },
    };
  }

  const result = await executeTwoPassEloBackfill({
    targetOrgId,
    isDryRun,
    inMemoryState,
  });

  console.log('\n--- Backfill Execution Finished ---');
  console.log(`Problems Calibrated: ${result.problemsCalibrated}`);
  console.log(`Persons Calibrated: ${result.personsCalibrated}`);
  process.exit(0);
}

run().catch((err) => {
  console.error('Backfill error:', err);
  process.exit(1);
});
