import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Link, useNavigate } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { RouteScroll } from '@/components/RouteScroll';
import { ThemeProvider } from '@/components/theme-provider';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem('theme');
  document.documentElement.classList.remove('dark', 'light');
});

function Controls() {
  const go = useNavigate();
  return <>
    <RouteScroll />
    <Link to="/app/settings/profile#goals">Goals</Link>
    <Link to="/app/settings/visa">Visa</Link>
    <button onClick={() => go(-1)}>Back</button>
  </>;
}

it('resets destination scroll, restores on back and leaves hash navigation alone', () => {
  vi.stubGlobal('scrollY', 380);
  const scroll = vi.spyOn(window, 'scrollTo');
  render(<MemoryRouter initialEntries={['/app/settings/profile']}><Controls /></MemoryRouter>);
  fireEvent.click(screen.getByText('Visa'));
  expect(scroll).toHaveBeenLastCalledWith({ top: 0, behavior: 'instant' });
  fireEvent.click(screen.getByText('Back'));
  expect(scroll).toHaveBeenLastCalledWith({ top: 380, behavior: 'instant' });
  fireEvent.click(screen.getByText('Goals'));
  expect(scroll).toHaveBeenCalledTimes(2);
});

it('keeps the document theme synchronized with the operating system and removes listeners', () => {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const changes = new EventTarget();
  media.addEventListener = changes.addEventListener.bind(changes);
  media.removeEventListener = changes.removeEventListener.bind(changes);
  let dark = true;
  Object.defineProperty(media, 'matches', {get: () => dark});
  vi.stubGlobal('matchMedia', () => media);
  localStorage.setItem('theme', 'invalid');
  const { unmount } = render(<ThemeProvider><span>Test</span></ThemeProvider>);
  expect(document.documentElement).toHaveClass('dark');
  dark = false;
  act(() => { changes.dispatchEvent(new Event('change')); });
  expect(document.documentElement).toHaveClass('light');
  unmount();
  dark = true;
  changes.dispatchEvent(new Event('change'));
  expect(document.documentElement).toHaveClass('light');
});
