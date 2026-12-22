// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({
  init: vi.fn(),
  captureException: vi.fn(),
}));

vi.mock('@sentry/react', () => ({
  init: sentry.init,
  captureException: sentry.captureException,
}));

describe('lazy Sentry client', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    sentry.init.mockClear();
    sentry.captureException.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('does not import or initialize the SDK when no DSN is configured', async () => {
    vi.stubEnv('VITE_SENTRY_DSN', '');
    const { clientSentryConfigured, initClientSentry, reportError } = await import('../lib/sentry.js');

    expect(clientSentryConfigured()).toBe(false);
    expect(initClientSentry()).toBe(false);
    reportError(new Error('unconfigured'));
    await Promise.resolve();

    expect(sentry.init).not.toHaveBeenCalled();
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it('initializes the SDK once and queues reports behind initialization', async () => {
    vi.stubEnv('VITE_SENTRY_DSN', 'https://public@example.ingest.sentry.io/42');
    vi.stubEnv('VITE_ENV', 'test');
    const { initClientSentry, reportError } = await import('../lib/sentry.js');

    expect(initClientSentry()).toBe(true);
    await vi.waitFor(() => expect(sentry.init).toHaveBeenCalledTimes(1));
    expect(sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({
        dsn: 'https://public@example.ingest.sentry.io/42',
        environment: 'test',
        tracesSampleRate: 0.05,
        maxBreadcrumbs: 50,
      }),
    );

    const error = new Error('configured');
    reportError(error, { route: '/home' });
    await vi.waitFor(() =>
      expect(sentry.captureException).toHaveBeenCalledWith(error, {
        extra: { route: '/home' },
      }),
    );
  });

  it('does not initialize twice when startup and a report race', async () => {
    vi.stubEnv('VITE_SENTRY_DSN', 'https://public@example.ingest.sentry.io/42');
    const { initClientSentry, reportError } = await import('../lib/sentry.js');

    expect(initClientSentry()).toBe(true);
    reportError(new Error('racing report'));
    expect(initClientSentry()).toBe(true);
    expect(initClientSentry()).toBe(true);

    await vi.waitFor(() => expect(sentry.captureException).toHaveBeenCalledTimes(1));
    expect(sentry.init).toHaveBeenCalledTimes(1);
  });

  it('starts initialization from a report even before startup calls init', async () => {
    vi.stubEnv('VITE_SENTRY_DSN', 'https://public@example.ingest.sentry.io/42');
    const { reportError } = await import('../lib/sentry.js');

    reportError(new Error('early'));
    await vi.waitFor(() => expect(sentry.init).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(sentry.captureException).toHaveBeenCalledTimes(1));
  });
});
