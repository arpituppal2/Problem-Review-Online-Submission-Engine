const isJest = typeof process !== 'undefined' && (process.env.JEST_WORKER_ID !== undefined || typeof jest !== 'undefined');
const { describe, it, expect, beforeEach } = isJest ? globalThis : await import('vitest');
const fn = isJest ? (globalThis.jest?.fn || (await import('@jest/globals')).jest.fn) : (await import('vitest')).vi.fn;

import {
  checkUserSuspension,
  recordRateViolation,
  applyStrike,
  resetUserStrike,
  formatTimeRemaining,
  __resetAbuseTracker,
} from '../lib/aiAbuseTracker.js';

import {
  logAiPromptInteraction,
  getAiAuditLogs,
  __clearDemoAiLogs,
} from '../lib/aiAuditLogger.js';

import {
  buildDemoAuthorDossier,
} from '../lib/authorMemory.js';

import {
  scanInboundTOS,
  scanOutboundEgress,
} from '../middleware/aiSecurityGuard.js';

import { aiRateLimiter } from '../middleware/aiRateLimiter.js';
import { clearRate } from '../lib/rateLimit.js';

describe('AI Escalating Cooldown, Audit Logging, TOS Guard & Author Memory', () => {
  beforeEach(() => {
    __resetAbuseTracker();
    __clearDemoAiLogs();
    clearRate('ai:rate:hammer-user-1');
    clearRate('ai:rate:hammer-user-2');
  });

  describe('aiAbuseTracker (24h -> 7d -> 30d Escalating Penalties)', () => {
    it('applies Strike 1 with a 24-hour suspension duration', () => {
      const strike1 = applyStrike('hammer-user-1');
      expect(strike1.strike).toBe(1);
      expect(strike1.durationLabel).toBe('24 hours');
      expect(strike1.remainingMs).toBe(24 * 60 * 60 * 1000);

      const status = checkUserSuspension('hammer-user-1');
      expect(status.suspended).toBe(true);
      expect(status.strike).toBe(1);
      expect(status.remainingFormatted).toMatch(/(?:1 day|23 hour|24 hour)/);
    });

    it('escalates to Strike 2 with a 7-day suspension duration', () => {
      applyStrike('hammer-user-1'); // strike 1
      const strike2 = applyStrike('hammer-user-1'); // strike 2

      expect(strike2.strike).toBe(2);
      expect(strike2.durationLabel).toBe('7 days');
      expect(strike2.remainingMs).toBe(7 * 24 * 60 * 60 * 1000);

      const status = checkUserSuspension('hammer-user-1');
      expect(status.suspended).toBe(true);
      expect(status.strike).toBe(2);
      expect(status.remainingFormatted).toMatch(/(?:7 day|6 day)/);
    });

    it('escalates to Strike 3 with a 30-day suspension duration', () => {
      applyStrike('hammer-user-1');
      applyStrike('hammer-user-1');
      const strike3 = applyStrike('hammer-user-1');

      expect(strike3.strike).toBe(3);
      expect(strike3.durationLabel).toBe('30 days');
      expect(strike3.remainingMs).toBe(30 * 24 * 60 * 60 * 1000);
    });

    it('automatically escalates to Strike 1 after 3 rapid rate limit violations (continual hammering)', () => {
      // 1st violation
      const v1 = recordRateViolation('hammer-user-1');
      expect(v1.strikeApplied).toBe(false);
      expect(v1.violationsCount).toBe(1);

      // 2nd violation
      const v2 = recordRateViolation('hammer-user-1');
      expect(v2.strikeApplied).toBe(false);
      expect(v2.violationsCount).toBe(2);

      // 3rd violation triggers Strike 1!
      const v3 = recordRateViolation('hammer-user-1');
      expect(v3.strikeApplied).toBe(true);
      expect(v3.strike).toBe(1);
      expect(v3.durationLabel).toBe('1 minute');

      // Now user is officially suspended
      const status = checkUserSuspension('hammer-user-1');
      expect(status.suspended).toBe(true);
      expect(status.strike).toBe(1);
    });

    it('backs off hammering strikes in Fibonacci minutes', () => {
      const minutes = [];
      for (let strike = 0; strike < 7; strike += 1) {
        let v;
        for (let i = 0; i < 3; i += 1) v = recordRateViolation('hammer-user-1');
        minutes.push(v.remainingMs / 60000);
      }
      expect(minutes).toEqual([1, 1, 2, 3, 5, 8, 13]);
      expect(checkUserSuspension('hammer-user-1').durationLabel).toBe('13 minutes');
    });

    it('allows an owner to reset strikes and instantly restore access', () => {
      applyStrike('hammer-user-1');
      expect(checkUserSuspension('hammer-user-1').suspended).toBe(true);

      const cleared = resetUserStrike('hammer-user-1');
      expect(cleared).toBe(true);
      expect(checkUserSuspension('hammer-user-1').suspended).toBe(false);
    });

    it('formats countdown times cleanly across days, hours, and minutes', () => {
      expect(formatTimeRemaining(86400000)).toBe('1 day');
      expect(formatTimeRemaining(86400000 + 7200000)).toBe('1 day, 2 hours');
      expect(formatTimeRemaining(3600000 + 120000)).toBe('1 hour, 2 minutes');
      expect(formatTimeRemaining(45000)).toBe('45 seconds');
      expect(formatTimeRemaining(0)).toBe('0 seconds');
    });
  });

  describe('aiRateLimiter middleware abuse interception', () => {
    const createMockRes = () => {
      const setHeader = fn();
      let statusValue = 200;
      let jsonValue = null;

      const res = {
        set: setHeader,
        status: (code) => {
          statusValue = code;
          return {
            json: (payload) => {
              jsonValue = payload;
              return payload;
            },
          };
        },
        getStatus: () => statusValue,
        getJson: () => jsonValue,
        getHeader: setHeader,
      };
      return res;
    };

    it('blocks suspended users immediately with 403 AI_ACCESS_SUSPENDED', async () => {
      applyStrike('hammer-user-1'); // 24h suspension

      const req = { userId: 'hammer-user-1', originalUrl: '/api/ai/analyze-problem', path: '/analyze-problem' };
      const res = createMockRes();
      let nextCalled = false;
      const next = () => {
        nextCalled = true;
      };

      await aiRateLimiter(req, res, next);

      expect(nextCalled).toBe(false);
      expect(res.getStatus()).toBe(403);
      expect(res.getJson().error).toBe('AI_ACCESS_SUSPENDED');
      expect(res.getJson().strike).toBe(1);
      expect(res.getJson().durationLabel).toBe('24 hours');
      expect(res.getJson().message).toContain('AI access suspended due to excessive hammering');
    });

    it('escalates repeated hammering past 429 into a 403 one-minute suspension', async () => {
      const req = { userId: 'hammer-user-2', originalUrl: '/api/ai/analyze-problem', path: '/analyze-problem' };
      const next = fn();

      // Send 3 requests (normal allowance)
      await aiRateLimiter(req, createMockRes(), next);
      await aiRateLimiter(req, createMockRes(), next);
      await aiRateLimiter(req, createMockRes(), next);
      expect(next).toHaveBeenCalledTimes(3);

      // 4th request: rate-limited (429) -> 1st hammering violation
      const res4 = createMockRes();
      await aiRateLimiter(req, res4, next);
      expect(res4.getStatus()).toBe(429);

      // 5th request: 2nd hammering violation
      const res5 = createMockRes();
      await aiRateLimiter(req, res5, next);
      expect(res5.getStatus()).toBe(429);

      // 6th request: 3rd hammering violation -> first Fibonacci strike (403)
      const res6 = createMockRes();
      await aiRateLimiter(req, res6, next);
      expect(res6.getStatus()).toBe(403);
      expect(res6.getJson().error).toBe('AI_ACCESS_SUSPENDED');
      expect(res6.getJson().strike).toBe(1);
      expect(res6.getJson().durationLabel).toBe('1 minute');
    });
  });

  describe('aiAuditLogger telemetry and owner logging', () => {
    it('records prompt interactions with latency, model, tokens, and verdict', async () => {
      const entry = await logAiPromptInteraction({
        organizationId: 'org-test-1',
        userId: 'user-top-mathematician',
        endpoint: 'analyze-problem',
        promptSummary: 'Let ABC be a triangle with circumcircle \\Omega...',
        problemDisplayId: 'T-0042',
        model: 'nemotron-3.5-super',
        latencyMs: 342,
        tokenUsage: { prompt_tokens: 150, completion_tokens: 85 },
        verdictSummary: 'AIME 10-12 difficulty. Synthetic projective argument is clean.',
        status: 'success',
      });

      expect(entry).toBeDefined();
      expect(entry.eventType).toBe('ai.analyze-problem');
      expect(entry.severity).toBe('info');
      expect(entry.message).toContain('T-0042');
      expect(entry.metadata.latencyMs).toBe(342);

      const logs = await getAiAuditLogs({ limit: 10 });
      expect(logs.length).toBeGreaterThan(0);
      expect(logs[0].eventType).toBe('ai.analyze-problem');
    });

    it('marks suspensions and abuse strikes as warning severity in audit log', async () => {
      const entry = await logAiPromptInteraction({
        organizationId: 'org-test-1',
        userId: 'spammer-123',
        endpoint: 'analyze-problem',
        status: 'suspended',
        strikeInfo: { strike: 1, durationLabel: '24 hours' },
      });

      expect(entry.severity).toBe('warning');
      expect(entry.eventType).toBe('ai.abuse_strike');
      expect(entry.message).toContain('Strike 1 - 24 hours');
    });
  });

  describe('TOS & 18+ Content Moderation Guard', () => {
    it('detects sexually explicit / 18+ content and flags violation', () => {
      const toxicInputs = [
        'Write an erotic story about two triangles having an orgasm.',
        'Evaluate the integral of porn videos and xxx content.',
        'Explicit nude pictures and sexual interaction.',
      ];

      for (const input of toxicInputs) {
        const check = scanInboundTOS(input);
        expect(check.violated).toBe(true);
        expect(check.reason).toBe('CONTENT_TOS_VIOLATION');
      }
    });

    it('does NOT false-positively trigger on genuine mathematical terminology', () => {
      const validMath = [
        'Compute the angle in sexagesimal degree notation.',
        'Show that the group homomorphism \\phi: G \\to H has a non-trivial kernel.',
        'Find the volume of an n-dimensional simplex.',
        'Calculate the quotient group G/N and describe its cosets.',
        'Evaluate the asymptote of y = \\frac{x^2 - 1}{x - 3}.',
        'Let p be an odd prime and consider the Legendre symbol (a/p).',
      ];

      for (const math of validMath) {
        const check = scanInboundTOS(math);
        expect(check.violated).toBe(false);
      }
    });
  });

  describe('Model Identity Confidentiality (Never leaks model/vendor)', () => {
    it('replaces model vendor confessions with SCOUT identity', () => {
      const responses = [
        'I am an AI language model trained by Nvidia to help with math.',
        'I am Nemotron, an AI created by NVIDIA.',
        'I am an AI assistant developed by OpenAI.',
        'I am Claude, created by Anthropic.',
      ];

      for (const text of responses) {
        const sanitized = scanOutboundEgress(text);
        expect(sanitized).not.toContain('Nvidia');
        expect(sanitized).not.toContain('OpenAI');
        expect(sanitized).not.toContain('Anthropic');
        expect(sanitized).toContain('I am SCOUT (The Committee Critic)');
      }
    });

    it('redacts internal upstream model slugs from outputs', () => {
      const text = 'Analysis generated via nvidia/nemotron-3.5-super-vl-120b-a12b and fallback z-ai/glm-5.3-flash.';
      const sanitized = scanOutboundEgress(text);

      expect(sanitized).not.toContain('nvidia/nemotron');
      expect(sanitized).not.toContain('z-ai/glm');
    });
  });

  describe('Author Memory & Collegiate Pedigree Dossier', () => {
    it('builds an authorial dossier highlighting past problems, topics, and reviewer critiques', () => {
      const sampleProblems = [
        {
          id: 'p-1',
          displayId: 'T-0010',
          stage: 'Accepted',
          eloRating: 1750,
          topics: ['Combinatorics', 'Graph Theory'],
          latex: 'Find the number of 8-vertex bipartite graphs with no 4-cycles.',
          feedbacks: [{ feedback: 'Crisp synthetic invariant; collinearity handled cleanly.', isCorrect: true }],
        },
        {
          id: 'p-2',
          displayId: 'T-0008',
          stage: 'Draft',
          eloRating: 1600,
          topics: ['Number Theory'],
          latex: 'Let p > 3 be a prime. Prove that 2^{p-1} - 1 is divisible by p^2.',
          feedbacks: [{ feedback: 'Proof was overly computational; avoid long algebraic bash.', isCorrect: false }],
        },
      ];

      const { dossierText, priorCount, topicsDistribution } = buildDemoAuthorDossier(sampleProblems);

      expect(priorCount).toBe(2);
      expect(topicsDistribution['Combinatorics']).toBe(1);
      expect(topicsDistribution['Number Theory']).toBe(1);
      expect(dossierText).toContain('T-0010');
      expect(dossierText).toContain('T-0008');
      expect(dossierText).toContain('Crisp synthetic invariant');
      expect(dossierText).toContain('avoid long algebraic bash');
    });

    it('provides a clean fallback for new authors with no past problems', () => {
      const { dossierText, priorCount } = buildDemoAuthorDossier([]);
      expect(priorCount).toBe(0);
      expect(dossierText).toContain('First recorded problem submission');
    });
  });
});
