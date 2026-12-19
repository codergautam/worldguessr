import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { useSession } from '../components/auth/auth';

afterEach(() => vi.unstubAllGlobals());

it('leaves session resolution until after render even when the API is configured', () => {
  const getItem = vi.fn(() => null);
  vi.stubGlobal('window', {
    location: { hostname: 'localhost' },
    cConfig: { apiUrl: 'http://localhost:3001' },
    localStorage: { getItem },
  });

  function SessionReader() {
    return useSession().data === false ? 'loading' : 'resolved';
  }

  expect(renderToString(createElement(SessionReader))).toBe('loading');
  expect(getItem).not.toHaveBeenCalled();
});
