// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DEFAULT_SCOUT_CHAT_WIDTH,
  SCOUT_CHAT_WIDTH_ATTR,
  SCOUT_CHAT_WIDTH_EVENT,
  SCOUT_CHAT_WIDTH_KEY,
  SCOUT_CHAT_WIDTH_OPTIONS,
  applyScoutChatWidth,
  getScoutChatWidth,
  normalizeScoutChatWidth,
  setScoutChatWidth,
} from '../v2/scoutChatWidth.js';

const clientRoot = resolve(process.cwd(), process.cwd().endsWith('client') ? '' : 'client');
const scoutCss = readFileSync(resolve(clientRoot, 'src/v2/styles/scout.css'), 'utf8');
const settingsCss = readFileSync(resolve(clientRoot, 'src/v2/pages/Settings.css'), 'utf8');

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute(SCOUT_CHAT_WIDTH_ATTR);
});

describe('Scout chat width preference', () => {
  it('offers Normal, Wider and Widest in that order', () => {
    expect(SCOUT_CHAT_WIDTH_OPTIONS.map((option) => option.label)).toEqual([
      'Normal',
      'Wider',
      'Widest',
    ]);
    expect(DEFAULT_SCOUT_CHAT_WIDTH).toBe('normal');
  });

  it('defaults to Normal and rejects unknown stored or passed values', () => {
    expect(getScoutChatWidth()).toBe('normal');
    window.localStorage.setItem(SCOUT_CHAT_WIDTH_KEY, 'gigantic');
    expect(getScoutChatWidth()).toBe('normal');
    expect(normalizeScoutChatWidth('widest')).toBe('widest');
    expect(normalizeScoutChatWidth(undefined)).toBe('normal');
  });

  it('saves, applies and announces each choice on the document root', () => {
    const changed = vi.fn();
    window.addEventListener(SCOUT_CHAT_WIDTH_EVENT, changed);

    expect(setScoutChatWidth('wider')).toBe('wider');
    expect(window.localStorage.getItem(SCOUT_CHAT_WIDTH_KEY)).toBe('wider');
    expect(document.documentElement.getAttribute(SCOUT_CHAT_WIDTH_ATTR)).toBe('wider');

    expect(setScoutChatWidth('widest')).toBe('widest');
    expect(document.documentElement.getAttribute(SCOUT_CHAT_WIDTH_ATTR)).toBe('widest');

    expect(setScoutChatWidth('bogus')).toBe('normal');
    expect(window.localStorage.getItem(SCOUT_CHAT_WIDTH_KEY)).toBe('normal');
    expect(document.documentElement.getAttribute(SCOUT_CHAT_WIDTH_ATTR)).toBe('normal');
    expect(changed).toHaveBeenCalledTimes(3);

    applyScoutChatWidth('wider');
    expect(document.documentElement.getAttribute(SCOUT_CHAT_WIDTH_ATTR)).toBe('wider');
    window.removeEventListener(SCOUT_CHAT_WIDTH_EVENT, changed);
  });

  it('keeps the chosen width in memory when localStorage writes fail', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    try {
      expect(setScoutChatWidth('widest')).toBe('widest');
      expect(getScoutChatWidth()).toBe('widest');
      applyScoutChatWidth();
      expect(document.documentElement.getAttribute(SCOUT_CHAT_WIDTH_ATTR)).toBe('widest');
    } finally {
      spy.mockRestore();
      setScoutChatWidth('normal');
    }
  });

  it('uses root width variables for the dock, composer, stage, suggestions and transcript', () => {
    expect(scoutCss).toMatch(
      /:root\s*\{[^}]*--scout-dock-width:\s*416px[^}]*--scout-content-width:\s*640px[^}]*--scout-transcript-width:\s*688px/s
    );
    expect(scoutCss).toMatch(
      /:root\[data-scout-chat-width='wider'\]\s*\{[^}]*--scout-dock-width:\s*560px[^}]*--scout-content-width:\s*800px[^}]*--scout-transcript-width:\s*848px/s
    );
    expect(scoutCss).toMatch(
      /:root\[data-scout-chat-width='widest'\]\s*\{[^}]*--scout-dock-width:\s*720px[^}]*--scout-content-width:\s*1000px[^}]*--scout-transcript-width:\s*1048px/s
    );
    expect(scoutCss).toMatch(/\.v2-scout\s*\{[^}]*width:\s*var\(--scout-dock-width/s);
    expect(scoutCss).toMatch(
      /\.scout-composer-wrap\s*\{[^}]*width:\s*min\(100%,\s*var\(--scout-content-width/s
    );
    expect(scoutCss).toMatch(
      /\.scout-transcript\s*\{[^}]*width:\s*min\(100%,\s*var\(--scout-transcript-width/s
    );
    expect(scoutCss).toMatch(
      /\.scout-stage\s*\{[^}]*width:\s*min\(100%,\s*var\(--scout-content-width/s
    );
    expect(scoutCss).toMatch(
      /\.scout-suggestions\s*\{[^}]*width:\s*min\(calc\(100% - 48px\),\s*var\(--scout-content-width/s
    );
    expect(scoutCss).toMatch(/\.v2-scout \.scout-composer-wrap\s*\{[^}]*width:\s*100%/s);
    expect(scoutCss).toMatch(/\.v2-scout \.scout-transcript\s*\{[^}]*width:\s*100%/s);
  });

  it('keeps the Scout composer Attach and Send targets square at every breakpoint', () => {
    expect(scoutCss).toMatch(
      /\.v2-app \.scout-composer \.scout-icon,[\s\S]*?\.v2-app \.scout-composer \.scout-send,[\s\S]*?\{[^}]*min-inline-size:\s*28px;[^}]*min-block-size:\s*28px;[^}]*max-inline-size:\s*28px;[^}]*max-block-size:\s*28px;/s
    );
    expect(scoutCss).toMatch(
      /@media \(pointer: coarse\)\s*\{\s*\.v2-app \.scout-composer \.scout-icon,[\s\S]*?\{[^}]*min-inline-size:\s*44px;[^}]*min-block-size:\s*44px;[^}]*max-inline-size:\s*44px;[^}]*max-block-size:\s*44px;/s
    );
  });

  it('styles the Settings → Scout width choices', () => {
    expect(settingsCss).toMatch(/\.v2-scout-width-options\s*\{/);
    expect(settingsCss).toMatch(/\.v2-scout-width-option\.on\s*\{/);
    expect(settingsCss).toMatch(/\.v2-scout-width-option:focus-visible\s*\{/);
  });
});
