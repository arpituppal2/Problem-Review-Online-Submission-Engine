import { describe, expect, it } from 'vitest';
import { describeSessionDevice } from '../utils/sessionDevice.js';

const MAC_CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const WINDOWS_EDGE =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';

describe('describeSessionDevice', () => {
  it('names the browser and operating system', () => {
    expect(describeSessionDevice({ userAgent: MAC_CHROME }).label).toBe('Chrome on macOS');
    expect(describeSessionDevice({ userAgent: WINDOWS_EDGE }).label).toBe('Edge on Windows');
  });

  it('keeps Safari distinct from Chrome on iOS', () => {
    expect(describeSessionDevice({ userAgent: IPHONE_SAFARI })).toMatchObject({
      browser: 'Safari',
      os: 'iOS',
      label: 'Safari on iOS',
    });
  });

  it('describes the session location from the time zone and locale', () => {
    expect(
      describeSessionDevice({
        userAgent: MAC_CHROME,
        timeZone: 'America/Los_Angeles',
        locale: 'en-US',
      }).location
    ).toBe('Los Angeles, US');
  });

  it('falls back without inventing a device or a place', () => {
    expect(describeSessionDevice({})).toEqual({
      browser: '',
      os: '',
      label: 'This device',
      location: '',
    });
    expect(describeSessionDevice({ timeZone: 'UTC', locale: 'en' })).toMatchObject({
      label: 'This device',
      location: '',
    });
  });
});
