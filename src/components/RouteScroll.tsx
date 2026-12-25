import { useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

/** BrowserRouter does not restore positions when the previous lazy page has
 * already unmounted. Remember a small, tab-local history by navigation key.
 * In-page anchors, tab state and query-only filter changes own their scroll. */
export function RouteScroll() {
  const location = useLocation();
  const navigation = useNavigationType();
  const positions = useRef(new Map<string, number>());
  const previousPath = useRef(location.pathname);

  useLayoutEffect(() => {
    const original = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    return () => { history.scrollRestoration = original; };
  }, []);

  useLayoutEffect(() => {
    const { pathname, key, hash } = location;
    const changed = pathname !== previousPath.current;
    previousPath.current = pathname;
    const saved = positions.current;
    let stop: (() => void) | undefined;

    if (changed && !hash) {
      const top = navigation === 'POP' ? saved.get(key) ?? 0 : 0;
      window.scrollTo({ top, behavior: 'instant' });
      if (top && window.scrollY < top) {
        // A lazy route may briefly be shorter than its final content. Stop
        // retrying as soon as the visitor takes over or the target is reached.
        const observer = new ResizeObserver(() => {
          window.scrollTo({ top, behavior: 'instant' });
          if (window.scrollY >= top) stop?.();
        });
        const cancel = () => stop?.();
        const events = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
        const timer = window.setTimeout(cancel, 2500);
        stop = () => {
          observer.disconnect();
          window.clearTimeout(timer);
          events.forEach(event => window.removeEventListener(event, cancel));
        };
        events.forEach(event => window.addEventListener(event, cancel, { passive: true }));
        observer.observe(document.body);
      }
    }

    return () => {
      stop?.();
      saved.set(key, window.scrollY);
      if (saved.size > 50) saved.delete(saved.keys().next().value!);
    };
  }, [location, navigation]);
  return null;
}
