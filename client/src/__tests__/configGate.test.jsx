// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as jestDomMatchers from '@testing-library/jest-dom/matchers';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

expect.extend(jestDomMatchers);

vi.mock('../utils/ConfigContext.jsx', () => ({
  ConfigProvider: ({ children }) => <div data-testid="config-provider">{children}</div>,
}));

import { ConfigGate } from '../v2/App.jsx';

afterEach(() => cleanup());

describe('ConfigGate', () => {
  it('does not mount the workspace config provider on a public route', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <ConfigGate>
          <div data-testid="public-child" />
        </ConfigGate>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('public-child')).toBeInTheDocument();
    expect(screen.queryByTestId('config-provider')).toBeNull();
  });

  it('shows the route fallback while the workspace provider loads', async () => {
    render(
      <MemoryRouter initialEntries={['/home']}>
        <ConfigGate>
          <div data-testid="workspace-child" />
        </ConfigGate>
      </MemoryRouter>,
    );

    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    expect(await screen.findByTestId('config-provider')).toBeInTheDocument();
    expect(screen.getByTestId('workspace-child')).toBeInTheDocument();
  });
});
