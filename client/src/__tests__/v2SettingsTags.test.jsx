// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ patch: vi.fn(), get: vi.fn() }));

vi.mock('../utils/api.js', () => ({ default: api }));

import SettingsTags from '../v2/pages/settings/SettingsTags.jsx';
import { resolveTagColor } from '../v2/domain/tagColors.js';

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue({
    data: { counts: { algebra: 4, probability: 1 }, totalProblems: 5, taggedProblems: 2 },
  });
  api.patch.mockImplementation((url, body) =>
    Promise.resolve({ data: { id: 'org-1', ...body } })
  );
});

describe('Settings → Tags', () => {
  it('shows every workspace tag and saves an admin color choice', async () => {
    const onSaved = vi.fn();
    render(
      <SettingsTags
        organization={{
          id: 'org-1',
          topics: ['Algebra', 'Probability'],
          tagGroups: {
            subject: ['Algebra', 'Probability'],
            tagColors: { Algebra: 'geometry' },
          },
        }}
        onSaved={onSaved}
      />
    );

    expect(screen.getByText('Algebra')).toBeTruthy();
    expect(screen.getByText('Probability')).toBeTruthy();
    expect(await screen.findByText('4 problems')).toBeTruthy();
    expect(screen.getByText('1 problem')).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith('/organizations/org-1/tag-counts');
    expect(screen.getByRole('button', { name: 'Green for Algebra' }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Indigo for Algebra' }));
    expect(screen.getByRole('button', { name: 'Indigo for Algebra' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Save tags' }));

    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    expect(api.patch.mock.calls[0][0]).toBe('/organizations/org-1/settings');
    expect(api.patch.mock.calls[0][1].topics).toEqual(['Algebra', 'Probability']);
    const saved = api.patch.mock.calls[0][1].tagGroups;
    expect(saved.subject).toEqual(['Algebra', 'Probability']);
    expect(saved.tagColors.Algebra).toBe('proof');
    expect(saved.tagColors.Probability).toBe(resolveTagColor('Probability'));
    expect(await screen.findByText('Tags saved.')).toBeTruthy();
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('accepts a custom hex and saves it as the tag color', async () => {
    render(
      <SettingsTags
        organization={{
          id: 'org-1',
          topics: ['Algebra'],
          tagGroups: {
            subject: ['Algebra'],
            tagColors: { Algebra: 'geometry' },
          },
        }}
      />
    );

    const hex = screen.getByLabelText('Custom hex color for Algebra');
    expect(hex.value).toBe('#197247');
    fireEvent.change(hex, { target: { value: '#2F6BFF' } });
    expect(hex.value).toBe('#2f6bff');

    fireEvent.click(screen.getByRole('button', { name: 'Save tags' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    expect(api.patch.mock.calls[0][1].tagGroups.tagColors.Algebra).toBe('#2f6bff');
    expect(await screen.findByText('Tags saved.')).toBeTruthy();
  });

  it('resets an invalid hex back to the current color', () => {
    render(
      <SettingsTags
        organization={{
          id: 'org-1',
          topics: ['Algebra'],
          tagGroups: { subject: ['Algebra'], tagColors: { Algebra: 'geometry' } },
        }}
      />
    );

    const hex = screen.getByLabelText('Custom hex color for Algebra');
    fireEvent.change(hex, { target: { value: '#12x' } });
    expect(hex.getAttribute('aria-invalid')).toBe('true');
    fireEvent.blur(hex);
    expect(hex.value).toBe('#197247');
    expect(hex.getAttribute('aria-invalid')).toBe('false');
  });

  it('adds a new tag with an automatic color and saves it', async () => {
    render(
      <SettingsTags
        organization={{
          id: 'org-1',
          topics: ['Algebra'],
          tagGroups: { subject: ['Algebra'], tagColors: { Algebra: 'geometry' } },
        }}
      />
    );

    const input = screen.getByLabelText('New tag name');
    fireEvent.change(input, { target: { value: '  Trigonometry  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));

    expect(input.value).toBe('');
    expect(screen.getByText('Trigonometry')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save tags' }));

    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    const body = api.patch.mock.calls[0][1];
    expect(body.topics).toEqual(['Algebra', 'Trigonometry']);
    expect(body.tagGroups.subject).toEqual(['Algebra', 'Trigonometry']);
    expect(body.tagGroups.tagColors.Trigonometry).toBe(resolveTagColor('Trigonometry'));
    expect(await screen.findByText('Tags saved.')).toBeTruthy();
  });

  it('rejects a duplicate tag name', () => {
    render(
      <SettingsTags
        organization={{
          id: 'org-1',
          topics: ['Algebra'],
          tagGroups: { subject: ['Algebra'], tagColors: { Algebra: 'geometry' } },
        }}
      />
    );

    fireEvent.change(screen.getByLabelText('New tag name'), { target: { value: 'algebra' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));

    expect(screen.getByRole('alert').textContent).toBe('“algebra” is already a tag.');
    expect(screen.getByLabelText('New tag name').value).toBe('algebra');
  });
});
