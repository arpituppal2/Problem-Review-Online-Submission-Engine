// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RouteTitleSync from '../v2/RouteTitleSync.jsx';
import { titleForPath } from '../v2/routeTitles.js';

afterEach(cleanup);

describe('browser tab titles', () => {
  it('names the desk surfaces instead of leaving the auth title behind', () => {
    expect(titleForPath('/inventory')).toBe('Problem Inventory — P.R.O.S.E.');
    expect(titleForPath('/exams')).toBe('Exams — P.R.O.S.E.');
    expect(titleForPath('/exams/ex-1')).toBe('Exam — P.R.O.S.E.');
    expect(titleForPath('/exams/ex-1/edit')).toBe('Exam Builder — P.R.O.S.E.');
    expect(titleForPath('/problem/p-1')).toBe('Problem — P.R.O.S.E.');
    expect(titleForPath('/drafts/draft-1')).toBe('Drafts — P.R.O.S.E.');
  });

  it('updates the document title on navigation', async () => {
    document.title = 'Sign in — P.R.O.S.E.';
    render(
      <MemoryRouter initialEntries={['/inventory']}>
        <RouteTitleSync />
      </MemoryRouter>
    );
    await waitFor(() => expect(document.title).toBe('Problem Inventory — P.R.O.S.E.'));
  });

  it('leaves auth and marketing titles to their pages', () => {
    document.title = 'Sign in — P.R.O.S.E.';
    render(
      <MemoryRouter initialEntries={['/login']}>
        <RouteTitleSync />
      </MemoryRouter>
    );
    expect(document.title).toBe('Sign in — P.R.O.S.E.');
    expect(titleForPath('/pricing')).toBeNull();
  });
});