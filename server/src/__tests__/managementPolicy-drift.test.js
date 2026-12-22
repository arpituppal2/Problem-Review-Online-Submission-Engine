// Drift guard for the duplicated managementPolicy.js (server + client).
//
// The two copies can't share one file without a shared package (server ESM vs
// client Vite), and a shared module for ~70 lines is over-engineering. The
// actual risk is the copies drifting apart — so this test imports both and
// asserts the shared functions produce identical output. It fails the moment
// one side changes behavior without the other.
import { describe, it, expect } from 'vitest';
import { fileURLToPath } from 'node:url';
import * as server from '../lib/managementPolicy.js';
// Vite's test transform won't resolve a relative import outside the server
// root, so build the client path from this file's own location.
const { pathToFileURL } = await import('node:url');
const clientUrl = new URL(
  '../../../client/src/utils/managementPolicy.js',
  pathToFileURL(fileURLToPath(new URL('.', import.meta.url))).href
);
const client = await import(clientUrl.href);

const INPUTS = [
  {},
  { leaderboardPoints: { idea: 5, endorsed: 20 }, endorsementThreshold: 3 },
  { leaderboardPoints: { idea: -10, hallOfFame: 50 }, endorsementThreshold: 0 },
  { leaderboardPoints: { idea: 999, endorsed: 999 }, endorsementThreshold: 99 },
  { belowEndorsementThresholdStatus: 'Resolved' },
  { unresolvedFeedbackBlocksEndorsement: true },
];

describe('managementPolicy server/client drift guard', () => {
  it('normalizeStatusRules matches across both copies', () => {
    for (const input of INPUTS) {
      expect(client.normalizeStatusRules(input)).toEqual(server.normalizeStatusRules(input));
    }
  });

  it('normalizeLeaderboardPoints matches across both copies', () => {
    for (const input of INPUTS) {
      expect(client.normalizeLeaderboardPoints(input)).toEqual(server.normalizeLeaderboardPoints(input));
    }
  });

  it('normalizeManagementPolicy matches across both copies', () => {
    for (const input of INPUTS) {
      expect(client.normalizeManagementPolicy(input)).toEqual(server.normalizeManagementPolicy(input));
    }
  });

  it('defaults match across both copies', () => {
    expect(client.DEFAULT_MANAGEMENT_POLICY).toEqual(server.DEFAULT_MANAGEMENT_POLICY);
    expect(client.DEFAULT_STATUS_RULES).toEqual(server.DEFAULT_STATUS_RULES);
    expect(client.DEFAULT_LEADERBOARD_POINTS).toEqual(server.DEFAULT_LEADERBOARD_POINTS);
  });
});
