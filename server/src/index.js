import express from 'express';
import compression from 'compression';
import { sendError } from './lib/apiError.js';
import { logSecurityAudit } from './lib/auditLogger.js';
import { initSentry, captureError } from './lib/sentry.js';
import dotenv from 'dotenv';
import { pathToFileURL } from 'node:url';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import prisma from './lib/db.js';
import { requestId } from './middleware/requestId.js';
import { egressGuard, egressMeter } from './middleware/egressBudget.js';
import maintenanceGate from './middleware/maintenance.js';
import authRoutes from './routes/auth.js';
import userRoutes from './routes/user.js';
import homeRoutes from './routes/home.js';
import problemRoutes from './routes/problem.js';
import searchRoutes from './routes/search.js';
import feedbackRoutes from './routes/feedback.js';
import examRoutes from './routes/exams.js';
import testsolveRoutes from './routes/testsolve.js';
import statsRoutes from './routes/stats.js';
import adminRoutes from './routes/admin.js';
import organizationRoutes from './routes/organizations.js';
import tournamentSettingsRoutes from './routes/tournamentSettings.js';
import workspaceRoutes from './routes/workspace.js';
import proseOwnerRoutes from './routes/proseOwner.js';
import problemCommentsRoutes from './routes/problemComments.js';
import supportRoutes, { handleInboundSupportEmail } from './routes/support.js';
import publicSupportRoutes from './routes/publicSupport.js';
import discussionRoutes from './routes/discussions.js';
import demoRoutes from './routes/demo.js';
import stripeRoutes from './routes/stripe.js';
import billingRoutes from './routes/billing.js';
import subteamRoutes from './routes/subteams.js';
import viewRoutes from './routes/views.js';
import registryRoutes from './routes/registry.js';
import importRoutes from './routes/import.js';
import texCompileRoutes from './routes/texCompile.js';
import eventRoutes from './routes/events.js';
import aiRoutes from './routes/ai.js';
import integrationRoutes from './routes/integrations.js';
import { TOPICS, SUPABASE_URL, SUPABASE_ANON_KEY } from './config/env.js';
import {
  BUILT_IN_ANSWER_TYPES,
  DEFAULT_WORKSPACE_TOPICS,
  ensureDefaultOrganization,
  serializeOrganization,
} from './lib/organization.js';
import {
  DEFAULT_PRICING_CONFIG,
  checkoutUrlForTier,
  createHelcimCheckoutSession,
  getPlatformPricing,
  normalizePricingConfig,
  startBillingSweep,
} from './lib/billing.js';
import { authenticate, decodeOptionalUser, requireWorkspaceAccess } from './middleware/auth.js';
import {
  authRateLimiter,
  meRateLimiter,
  orgCreateRateLimiter,
  userRateLimiter,
  searchRateLimiter,
  publicBillingRateLimiter,
  burstRateLimiter,
  createRateLimiter,
  rateLimitLogger,
  ipKeyGenerator,
} from './middleware/rateLimit.js';
import { getClientIp } from './middleware/rateLimit.js';
import { supabaseBridgeStatus } from './lib/supabase.js';
import { startEmbeddingWorker } from './lib/embeddings.js';
import { startContinuousEloRecalibrationWorker } from './lib/continuousEloWorker.js';
import { startNotificationArchiveCleanup } from './lib/notificationInbox.js';
import { startStaleReviewNotifier } from './lib/staleReviewNotifier.js';
import { startScoutDailyBriefScheduler } from './lib/scoutDailyBrief.js';
import { startScoutProblemAuditScheduler } from './lib/scoutProblemAudit.js';
import { startScoutProblemAuditRunner } from './lib/scoutProblemAuditRunner.js';
import { loadMaintenanceFlag } from './middleware/maintenance.js';
dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;
const HOST = process.env.HOST || '0.0.0.0';

// Sentry error tracking (no-op without SENTRY_DSN) + process-level capture so
// an unhandled exception/rejection during a live event reaches an alert.
initSentry();
process.on('unhandledRejection', (reason) => {
  captureError(reason instanceof Error ? reason : new Error(String(reason)), {
    type: 'unhandledRejection',
  });
});
process.on('uncaughtException', (err) => {
  captureError(err, { type: 'uncaughtException' });
});
// On Railway/Postgres, cold starts need ~1-2s for the DB container to be reachable.
// 8 attempts × 2.5s = 20s was blocking startup for 25-30s total. Reduced to 3×500ms.
const DB_BOOT_ATTEMPTS = Number(process.env.DB_BOOT_ATTEMPTS || 3);
const DB_BOOT_DELAY_MS = Number(process.env.DB_BOOT_DELAY_MS || 500);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const isDatabaseConnectionError = (error) => {
  const message = `${error?.code || ''} ${error?.message || ''}`;
  return /P1001|Can't reach database server|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/i.test(message);
};

const runWithDatabaseRetry = async (label, task) => {
  let lastError;
  for (let attempt = 1; attempt <= DB_BOOT_ATTEMPTS; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      lastError = error;
      if (!isDatabaseConnectionError(error) || attempt === DB_BOOT_ATTEMPTS) break;
      console.warn(
        `${label} database connection failed (${attempt}/${DB_BOOT_ATTEMPTS}); retrying in ${DB_BOOT_DELAY_MS}ms.`
      );
      await sleep(DB_BOOT_DELAY_MS);
    }
  }
  throw lastError;
};

// Trust proxy for correct IP detection behind load balancers/proxies
app.set('trust proxy', 1);

// Security headers with Helmet
app.use(
  helmet({
    // Disable CSP for now to avoid breaking inline styles/scripts
    // Re-enable with proper nonces/hash-based CSP in production
    contentSecurityPolicy: false,
    // Prevent clickjacking
    frameguard: { action: 'deny' },
    // Enable HSTS
    hsts: {
      maxAge: 31536000, // 1 year
      includeSubDomains: true,
      preload: true,
    },
    // Prevent MIME type sniffing
    noSniff: true,
    // XSS filter (legacy but still useful)
    xssFilter: true,
    // Referrer policy
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    // Permissions policy
    permittedCrossDomainPolicies: false,
    // Hide server info
    hidePoweredBy: true,
  })
);

// Additional security headers not covered by helmet
app.use((req, res, next) => {
  // Prevent caching of sensitive responses
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Surrogate-Control', 'no-store');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(), payment=()');
  // Remove server header
  res.removeHeader('X-Powered-By');
  next();
});

// Slow-request log: trivial endpoints sometimes answer in 2s+ while warm
// probes sit at ~150ms (shared-CPU steal vs. slow query was indistinguishable
// from outside). One JSON line per request over SLOW_REQUEST_MS so Railway
// logs show exactly which paths stall and by how much. Query string excluded
// (may carry tokens); path only.
const SLOW_REQUEST_MS = Number(process.env.SLOW_REQUEST_MS || 1000);
app.use((req, res, next) => {
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    try {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      if (ms >= SLOW_REQUEST_MS) {
        console.warn(
          JSON.stringify({
            type: 'slow_request',
            method: req.method,
            path: req.path,
            status: res.statusCode,
            ms: Math.round(ms),
          })
        );
      }
    } catch {
      // logging must never break a response
    }
  });
  next();
});

// Global rate limit logging
app.use(rateLimitLogger);

// Allowed origins. Keep this exact-origin: credentialed CORS must never trust
// every Vercel deployment. Add future aliases through CORS_ORIGINS as a
// comma-separated env var (for example, a specific Vercel preview URL).
const normalizeOrigin = (value) => String(value || '').trim().replace(/\/+$/, '');
const configuredCorsOrigins = String(process.env.CORS_ORIGINS || '')
  .split(',')
  .map(normalizeOrigin)
  .filter(Boolean);
const ALLOWED_ORIGINS = new Set(
  [
    'http://localhost:5173',
    'http://localhost:3000',
    'http://127.0.0.1:5173',
    'http://127.0.0.1:3000',
    // Deployed/preview origins come exclusively from env: CLIENT_URL plus
    // optional CORS_ORIGINS. No deployment domains are hardcoded in source.
    process.env.CLIENT_URL,
    ...configuredCorsOrigins,
  ]
    .map(normalizeOrigin)
    .filter(Boolean)
);

const isLocalDevOrigin = (origin = '') => /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);

// CORS configuration. Preview origins must be added explicitly; trusting every
// Vercel deployment would let an unrelated site read credentialed GET requests.
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (ALLOWED_ORIGINS.has(normalizeOrigin(origin)) || isLocalDevOrigin(origin)) {
        return callback(null, true);
      }
      return callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    // X-PROSE-Demo is the demo-mode marker header the client sets on every
    // proxied demo request (see client/src/utils/DemoContext.jsx). Without it
    // in the allow-list the preflight is rejected and demo mode never loads.
    // x-prose-owner marks owner-desk requests; it must also be allowed when
    // the client and API are hosted on different origins.
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-PROSE-Demo', 'X-PROSE-Owner'],
    exposedHeaders: ['X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset'],
    maxAge: 86400, // 24 hours
  })
);

// Global burst protection (applied to all routes AFTER CORS so rejected
// requests still carry Access-Control-Allow-Origin and surface as a clean
// 429 instead of a confusing CORS error on the client).
app.use(burstRateLimiter);

// Stripe webhook needs raw body - register BEFORE body parser
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), stripeRoutes);

// Body parsing with size limits
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());

// Gzip all JSON/API responses — the live-mode state payloads are LaTeX-heavy
// and compress ~5-10x. This is what keeps the student poll egress inside the
// Supabase free tier (5 GB/mo) at hundreds of concurrent students.
// NOTE: Server-Sent Events (SSE / text/event-stream) MUST bypass compression
// so chunks are never buffered by zlib transform streams.
app.use(
  compression({
    filter: (req, res) => {
      if (
        req.headers.accept === 'text/event-stream' ||
        String(req.path || '').endsWith('/stream') ||
        String(req.originalUrl || '').includes('/stream')
      ) {
        return false;
      }
      return compression.filter(req, res);
    },
  })
);

// Stripe checkout/portal routes — the router declares absolute paths, so it is
// mounted at root (after the body parser). Auth is applied inline per-route.
app.use(stripeRoutes);

// DX8: request-id correlation before logging and routes.
app.use(requestId);
// Egress accounting (CSO 8f2927d7): meter response volume per authenticated
// user on GETs. The meter must sit after the request body parsers but needs
// no route context; the per-mount guard below enforces the budget early.
app.use(egressMeter);

// Detailed access log — one line per request: method, path, status, duration,
// IP, request id. Every route, no exceptions (health checks log too — a 503
// from /health is exactly what you want in the log during an incident).
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    const line = `[REQUEST] ${req.method} ${req.originalUrl} -> ${res.statusCode} ${duration}ms ip=${getClientIp(req)} rid=${req.requestId}`;
    if (duration > 1000) {
      console.warn(`${line} [SLOW]`);
    } else {
      console.log(line);
    }
  });
  next();
});

// Maintenance mode gate — sits after requestId (needs rid) and the access log
// (blocked requests must appear in the log), before every route. Reads the
// PlatformSetting flag on every request so flipping it takes effect instantly.
app.use(maintenanceGate);

// Apply separate rate limiters: generous for /me (fires on every page load),
// strict for login/register/password-help/etc.
app.get('/api/auth/me', meRateLimiter);
app.patch('/api/auth/me', meRateLimiter);
app.use('/api/auth', authRateLimiter, authRoutes);
// Apply org creation rate limiter
app.post('/api/auth/create-organization', orgCreateRateLimiter);

// Demo session creation — strict: each session allocates in-memory state, so
// cap creations tightly to bound the demoSessions map.
app.post(
  '/api/demo/session',
  createRateLimiter({
    windowMs: 60000,
    max: 20,
    message: 'Too many demo requests',
    keyGenerator: ipKeyGenerator,
  })
);

// Demo proxy — generous: every demo API call funnels through this single
// route (client/src/utils/DemoContext.jsx rewrites all /api/* calls to
// /demo/proxy?__demoPath=...), so a tight limit here breaks normal demo
// browsing — a reviewer clicking through the dashboard, inventory, exams, and
// a registry search easily fires 20+ proxied requests in a minute. The proxy
// is authenticated by a demo JWT and only touches in-memory state.
app.use(
  '/api/demo',
  createRateLimiter({
    windowMs: 60000,
    max: 600,
    message: 'Too many demo requests',
    keyGenerator: ipKeyGenerator,
  }),
  demoRoutes
);

// Owner routes - strict rate limiting, no auth required but heavily restricted
app.use(
  '/api/prose-owner',
  createRateLimiter({ windowMs: 60000, max: 100, keyGenerator: ipKeyGenerator }),
  proseOwnerRoutes
);

// Public support — strict enough that a script cannot flood the owner's inbox.
// A real visitor rarely needs more than one inquiry; five per ten minutes
// leaves room to correct a typo without opening an email firehose.
app.use(
  '/api/public/support',
  createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 5,
    message: 'Too many support inquiries. Please try again later.',
    keyGenerator: ipKeyGenerator,
  }),
  publicSupportRoutes
);

// Signed provider webhook for inbound support email. It authenticates with a
// shared secret, not a user session, so it must be mounted before the
// authenticated /api/support router.
app.post(
  '/api/support/inbound-email',
  createRateLimiter({
    windowMs: 60 * 1000,
    max: 30,
    message: 'Too many inbound support email requests.',
    keyGenerator: ipKeyGenerator,
  }),
  handleInboundSupportEmail
);

// Authenticated API routes - user-based rate limiting
app.use('/api/support', authenticate, userRateLimiter, supportRoutes);
app.use('/api/user', authenticate, requireWorkspaceAccess(), userRateLimiter, userRoutes);
app.use('/api/home', authenticate, requireWorkspaceAccess(), userRateLimiter, homeRoutes);
app.use('/api/discussions', authenticate, requireWorkspaceAccess(), egressGuard, userRateLimiter, discussionRoutes);

// Problem routes with search limiter on GET
app.use(
  ['/api/problems', '/api/problem'],
  authenticate,
  requireWorkspaceAccess(['inventory', 'write', 'feedback', 'exams', 'archive']),
  egressGuard,
  (req, res, next) => {
    if (req.method === 'GET' && (req.query.search || req.query.topic)) {
      return searchRateLimiter(req, res, next);
    }
    return userRateLimiter(req, res, next);
  },
  problemRoutes
);

app.use(
  '/api/problems/:problemId/comments',
  authenticate,
  requireWorkspaceAccess(['inventory', 'write', 'feedback', 'exams', 'archive']),
  userRateLimiter,
  problemCommentsRoutes
);
app.use('/api/feedback', authenticate, requireWorkspaceAccess('feedback'), egressGuard, userRateLimiter, feedbackRoutes);
// Global ⌘K search — org-scoped content lookup (problems/exams/topics).
app.use(
  '/api/search',
  authenticate,
  requireWorkspaceAccess(),
  egressGuard,
  searchRateLimiter,
  searchRoutes
);
app.use('/api/exams', authenticate, requireWorkspaceAccess('exams'), egressGuard, userRateLimiter, examRoutes);
app.use(
  '/api/testsolve',
  authenticate,
  requireWorkspaceAccess(),
  egressGuard,
  userRateLimiter,
  testsolveRoutes
);
app.use('/api/stats', authenticate, requireWorkspaceAccess(), egressGuard, userRateLimiter, statsRoutes);
app.use('/api/admin', authenticate, requireWorkspaceAccess(), userRateLimiter, adminRoutes);
app.use(
  '/api/tournament',
  authenticate,
  requireWorkspaceAccess(),
  userRateLimiter,
  tournamentSettingsRoutes
);
app.use('/api/organizations', userRateLimiter, organizationRoutes);
app.use('/api/workspace', authenticate, requireWorkspaceAccess(), userRateLimiter, workspaceRoutes);

// Billing routes — user-based rate limiting
app.use('/api/billing', authenticate, requireWorkspaceAccess(), userRateLimiter, billingRoutes);
app.use('/api/subteams', authenticate, requireWorkspaceAccess(), userRateLimiter, subteamRoutes);
// Saved views: a named filter over the workspace's own content. Org-scoped by
// RLS; personal-unless-shared is enforced in the route file.
app.use('/api/views', authenticate, requireWorkspaceAccess(), userRateLimiter, viewRoutes);

// Registry: similarity + index status (org-isolated). Search-limited on GET.
app.use(
  '/api/registry',
  authenticate,
  requireWorkspaceAccess(),
  egressGuard,
  (req, res, next) => {
    if (req.method === 'GET') return searchRateLimiter(req, res, next);
    return userRateLimiter(req, res, next);
  },
  registryRoutes
);

// CSV import: preview + commit (admin-gated, org-scoped).
app.use('/api/import', authenticate, requireWorkspaceAccess(), userRateLimiter, importRoutes);

// LaTeX -> PDF compile (exam builder "Compile to PDF"). The folded-in route
// requires app authentication before starting a Tectonic process; generated PDF
// reads remain temporary-ID based (see routes/texCompile.js).
app.use('/api', texCompileRoutes);

// AI operations (Skeptical math critic, auto-tagger, NIM proxy)
app.use('/api/ai', aiRoutes);

// Community & Discord integrations (zero-friction raw draft ingestion)
app.use('/api/integrations', integrationRoutes);

// First-party funnel telemetry — optional auth so wizard steps fire before a
// session exists (OTP challenge flow); capped per-IP to bound abuse.
app.use(
  '/api/events',
  createRateLimiter({
    windowMs: 60000,
    max: 60,
    message: 'Too many event requests',
    keyGenerator: ipKeyGenerator,
  }),
  eventRoutes
);

// Public config
const getPublicPricing = async () => {
  try {
    return await getPlatformPricing(prisma);
  } catch (error) {
    console.warn('Public pricing fell back to default pricing because the database was unavailable.');
    return normalizePricingConfig(DEFAULT_PRICING_CONFIG);
  }
};

app.get('/api/public/pricing', async (req, res) => {
  try {
    res.json(await getPublicPricing());
  } catch (error) {
    sendError(res, 500, 'FAILED_TO_LOAD_PRICING', 'Failed to load pricing.');
  }
});

app.post('/api/public/checkout', publicBillingRateLimiter, async (req, res) => {
  try {
    const pricing = await getPublicPricing();
    const planId = String(req.body?.planId || '')
      .trim()
      .toLowerCase();
    const cycle =
      String(req.body?.cycle || 'monthly')
        .trim()
        .toLowerCase() === 'yearly'
        ? 'yearly'
        : 'monthly';
    const tier = pricing.tiers.find((item) => item.id === planId);
    const checkoutUrl = tier ? checkoutUrlForTier(tier, cycle) : '';
    if (!tier || tier.id === 'free') {
      return sendError(
        res,
        400,
        'THIS_PLAN_DOES_NOT_REQUIRE_CHECKOUT',
        'This plan does not require checkout.'
      );
    }
    if (checkoutUrl) {
      return res.json({ checkoutUrl });
    }
    const checkoutSession = await createHelcimCheckoutSession(tier, cycle, {
      currency: pricing.currency || 'USD',
    });
    if (checkoutSession?.checkoutToken) {
      return res.json(checkoutSession);
    }
    return res.json({
      checkoutPending: true,
      setupUrl: `/create-organization?plan=${encodeURIComponent(tier.id)}&cycle=${encodeURIComponent(cycle)}`,
    });
  } catch (error) {
    return sendError(res, 500, 'FAILED_TO_START_CHECKOUT', 'Failed to start checkout.');
  }
});

app.get('/api/config', async (req, res) => {
  try {
    const decoded = await decodeOptionalUser(req);
    const user = decoded?.userId
      ? await prisma.user.findUnique({
          where: { id: decoded.userId },
          include: {
            organizationMemberships: {
              include: { organization: { include: { themeSettings: true } } },
            },
          },
        })
      : null;
    const membership = user?.organizationMemberships?.find(
      (entry) => entry.organizationId === user.activeOrganizationId
    );
    const organization = membership?.status === 'approved' ? membership.organization : null;
      res.json({
        appName: 'PROSE',
        topics: organization?.topics?.length ? organization.topics : TOPICS,
        emailDomain: null,
        setupContactEmail: process.env.PROSE_SETUP_CONTACT_EMAIL || '',
        organization: organization ? serializeOrganization(organization) : null,
        problemIdPolicies: [
          'global_number',
          'initials_sequence',
          'topic_sequence',
          'author_name_sequence',
          'round_slot',
        ],
        examTypes: organization?.answerTypes?.length ? organization.answerTypes : BUILT_IN_ANSWER_TYPES,
        supabaseUrl: SUPABASE_URL || null,
        supabaseAnonKey: SUPABASE_ANON_KEY || null,
      });
    } catch (error) {
      res.json({
        appName: 'PROSE',
        topics: TOPICS?.length ? TOPICS : DEFAULT_WORKSPACE_TOPICS,
        emailDomain: null,
        setupContactEmail: process.env.PROSE_SETUP_CONTACT_EMAIL || '',
        organization: null,
        problemIdPolicies: [
          'global_number',
          'initials_sequence',
          'topic_sequence',
          'author_name_sequence',
          'round_slot',
        ],
        examTypes: BUILT_IN_ANSWER_TYPES,
        supabaseUrl: SUPABASE_URL || null,
        supabaseAnonKey: SUPABASE_ANON_KEY || null,
      });
    }
  });

// Health check — performs a real (cheap) DB round-trip so an external
// uptime monitor hitting /health means something: 200 = API + DB alive,
// 503 = DB unreachable. /health/db is kept as an explicit alias.
const dbHealth = async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok' });
  } catch (error) {
    res.status(503).json({
      status: 'error',
      error: 'database_unreachable',
    });
  }
};

app.get('/health', dbHealth);
app.get('/health/db', dbHealth);

// Root entry: browser requests redirect to frontend web client; API callers receive status JSON.
app.get('/', (req, res) => {
  if (req.accepts('html')) {
    const clientUrl =
      process.env.CLIENT_URL ||
      (process.env.NODE_ENV === 'production' ? 'https://prose.lamt.net' : 'http://localhost:8080');
    return res.redirect(clientUrl);
  }
  res.json({ name: 'P.R.O.S.E API', status: 'ok', version: '2.0.0' });
});

app.get(['/api', '/api/'], (req, res) => {
  res.json({ name: 'P.R.O.S.E API', status: 'ok', version: '2.0.0' });
});

// Public maintenance status — the client's MaintenanceGate polls this (and
// reads it once on boot) to decide whether to show the lock screen. Exempt
// from the gate itself so it is answerable while maintenance is active.
app.get('/api/public/maintenance', async (req, res) => {
  try {
    const active = await loadMaintenanceFlag();
    res.json({ maintenance: active });
  } catch {
    // Ambiguous: the flag is unknown. Reporting NOT under maintenance keeps
    // the client's retry loop cheap; the API gate itself stays authoritative.
    res.json({ maintenance: false });
  }
});

const start = async () => {
  // Production refuses to boot without the RLS-enforced connection: silently
  // falling back to the privileged (RLS-bypassing) client in production would
  // mean every app query runs unfiltered at the row level. Dev/test may
  // degrade to the privileged path (no RLS configured) and stay unchanged.
  if (process.env.NODE_ENV === 'production' && !process.env.RLS_DATABASE_URL) {
    console.error(
      'Refusing to boot: NODE_ENV=production requires RLS_DATABASE_URL ' +
        '(the app_user connection). Set it in Railway before starting PROSE — ' +
        'without it, queries run on the privileged RLS-bypassing connection.'
    );
    process.exit(1);
  }

  // An anon-only Supabase configuration looks "configured" to every bridge
  // call site while the service-role client those calls need is absent, so
  // identity linking fails silently and every NEW account is left unable to
  // authenticate in production (the session needs that identity to run under
  // RLS). Not fatal — the app still serves existing accounts — but it must be
  // impossible to miss in the log.
  const bridge = supabaseBridgeStatus();
  if (process.env.NODE_ENV === 'production' && bridge.hasUrl && bridge.hasAnonKey && !bridge.hasServiceRoleKey) {
    console.error(
      'SUPABASE_SERVICE_ROLE_KEY is missing: new accounts cannot be linked to Supabase Auth ' +
        'and will be unable to sign in. Set it, then run `npm run auth:bridge-users -- --apply` ' +
        'to repair accounts that are already stuck.'
    );
  }

  app.listen(PORT, HOST, () => {
    console.log(`PROSE server listening on ${HOST}:${PORT}`);
  });

  try {
    await runWithDatabaseRetry('Startup', () => ensureDefaultOrganization(prisma));
    // Background registry embedding worker (no-op until EMBEDDING_ENDPOINT is set).
    startEmbeddingWorker(prisma);
    startNotificationArchiveCleanup(prisma);
    try {
      startContinuousEloRecalibrationWorker(prisma);
    } catch (error) {
      console.error('Continuous ELO recalibration worker failed to start:', error?.message || error);
    }
    try {
      startStaleReviewNotifier(prisma);
    } catch (error) {
      console.error('Stale review notifier failed to start:', error?.message || error);
    }
    try {
      startScoutDailyBriefScheduler(prisma);
    } catch (error) {
      console.error('Daily Brief scheduler failed to start:', error?.message || error);
    }
    try {
      startScoutProblemAuditScheduler(prisma);
      startScoutProblemAuditRunner(prisma);
    } catch (error) {
      console.error('Scout audit worker failed to start:', error?.message || error);
    }
    // Daily billing lifecycle sweep (T-3 trial emails, grace expiry -> frozen,
    // frozen expiry -> free). Runs once 60s after boot for catch-up, then
    // every 24h; every run is internally try/catch'd so it can never crash
    // boot or the process. Hobby runs one replica so in-process scheduling is
    // safe — at multi-replica each replica would fire the sweep (duplicate
    // notices/Stripe calls), so move it to a single worker or PG advisory
    // locks before scaling out.
    try {
      startBillingSweep(prisma);
    } catch (error) {
      console.error('Billing sweep scheduler failed to start:', error?.message || error);
    }
  } catch (error) {
    console.error(
      'Database initialization failed. Starting public and demo routes while database-backed workspace routes report errors.',
      error
    );
  }
};

app.use((err, req, res, next) => {
  console.error('[EXPRESS ERROR]', err);
  if (res.headersSent) return next(err);
  const status =
    Number.isInteger(err.status) && err.status >= 400 && err.status < 600
      ? err.status
      : 500;

  // Diagnostic logging to SecurityAuditLog for all 500 crashes and unhandled exceptions
  if (status >= 500) {
    logSecurityAudit({
      organizationId: req.activeOrganization?.id || null,
      actorUserId: req.userId || null,
      severity: 'error',
      eventType: 'error.crash',
      message: `HTTP 500 at ${req.method} ${req.originalUrl || req.url}: ${err?.message || 'Internal server error'}`,
      metadata: {
        method: req.method,
        path: req.originalUrl || req.url,
        status,
        stack: err?.stack || String(err),
        query: req.query || {},
        params: req.params || {},
      },
      ipAddress: req.ip || req.headers['x-forwarded-for'],
    }).catch(() => {});
  }

  // Never reflect an internal exception message to an API caller. Route-level
  // handlers already send intentional 4xx messages through sendError().
  const message = status >= 500 ? 'Internal server error' : err.message || 'Request failed.';
  const code = status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_FAILED';
  return sendError(res, status, code, message);
});

// Start listening only when executed directly (node src/index.js). When this
// module is imported (supertest tests, node -e), the app is exported without
// listening. argv[1] can be undefined under node -e, hence the guard.
// PROSE_ROLE=worker loads the job-loop entry instead of the API listen path.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.PROSE_ROLE === 'worker') {
    // Dynamic import keeps worker boot off the API listen path without TLA.
    import('./worker.js').catch((err) => {
      console.error('Worker failed to start:', err);
      process.exit(1);
    });
  } else {
    start();
  }
}

export { app };
