import { quizModeFromPath } from '@shared/modes/client';
import { landingFromPath } from '@shared/modes/landings';

// Rewrite before Expo Router handles either a cold start or an incoming URL.
// A second listener would race the unmatched-route redirect back to home.
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  if (!path.includes('quizzes')) return path;
  try {
    const url = new URL(path, 'https://www.worldguessr.com');
    let route = url.pathname;
    if (url.protocol === 'worldguessr:') {
      if (url.hostname) route = '/' + url.hostname + route;
    } else if (url.protocol !== 'https:' || !['worldguessr.com', 'www.worldguessr.com'].includes(url.hostname)) {
      return path;
    }
    if (!/^\/quizzes(?:\/|$)/.test(route)) return path;
    const mode = quizModeFromPath(route);
    if (mode) return '/quiz/' + mode + (url.searchParams.get('islands') === '1' ? '?islands=1' : '');
    const board = landingFromPath(route);
    return board ? '/quiz/' + board.mode + '?region=' + encodeURIComponent(board.region) : '/quiz';
  } catch {
    return '/';
  }
}
