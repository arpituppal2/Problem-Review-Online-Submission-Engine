/**
 * Build/repair the blind search index.
 *
 *   npm --prefix server run search:backfill
 *   npm --prefix server run search:backfill -- <organizationId>
 *
 * Safe to re-run: each problem's tokens are replaced, not appended.
 */
import prisma from '../lib/db.js';
import { backfillSearchIndex } from '../lib/searchIndex.js';

const organizationId = process.argv[2] || process.env.PROSE_ORG_ID || null;

try {
  const result = await backfillSearchIndex({ organizationId });
  console.log(
    `Search index complete: ${result.indexed} problem(s) indexed${
      organizationId ? ` in ${organizationId}` : ''
    }, ${result.failed} failed.`
  );
  if (result.failed > 0) process.exitCode = 1;
} catch (error) {
  console.error('Search backfill failed:', error?.message || error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
