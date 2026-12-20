import { quizModeFromPath } from '@shared/modes/client';
import { landingFromPath } from '@shared/modes/landings';

// Rewrite before Expo Router handles either a cold start or an incoming URL.
// Pushing the same screen from a listener can remount the root during startup.
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  try {
    const url = new URL(path, 'https://www.worldguessr.com');
    let route = url.pathname;
    if (url.protocol === 'worldguessr:') {
      if (url.hostname) route = '/' + url.hostname + route;
    } else if (url.protocol !== 'https:' || !['worldguessr.com', 'www.worldguessr.com'].includes(url.hostname)) {
      return path;
    }

    // The website also shares localized links and query-style map URLs.
    const screen = route.replace(/^\/(en|fr|es|de|ru)(?=\/|$)/i, '') || '/';
    if (screen === '/' && !url.searchParams.has('party')) {
      const slug = url.searchParams.get('map');
      if (slug) return '/map/' + encodeURIComponent(slug);
    }
    if (screen === '/map' || screen === '/map/') {
      const slug = url.searchParams.get('s') || url.searchParams.get('slug');
      if (slug) return '/map/' + encodeURIComponent(slug);
    }
    if (/^\/(map|user|daily)(?:\/|$)/.test(screen)) return screen + url.search + url.hash;

    if (!/^\/quizzes(?:\/|$)/.test(screen)) return path;
    const mode = quizModeFromPath(screen);
    if (mode) return '/quiz/' + mode + (url.searchParams.get('islands') === '1' ? '?islands=1' : '');
    const board = landingFromPath(screen);
    return board ? '/quiz/' + board.mode + '?region=' + encodeURIComponent(board.region) : '/quiz';
  } catch {
    return '/';
  }
}
