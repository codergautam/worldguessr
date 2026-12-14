/**
 * Handles incoming deep links — both the custom `worldguessr://` scheme and
 * `https://worldguessr.com/...` universal links / app links — and routes them to
 * the matching in-app screen. Mirrors the web URL shapes (home.js, map.js,
 * user.js, daily):
 *
 *   /?party=CODE  /map?s=SLUG  /map/SLUG  /?map=SLUG  /user?u=NAME  /daily
 *
 * Locale-prefixed variants (`/fr/daily`, `/es/map/...`) are handled too.
 *
 * Party invites are the one link that feeds the multiplayer store rather than
 * navigating directly — home.tsx owns entering the unified multiplayer screen
 * once `inGame` flips, so we just join and let it navigate (web parity).
 *
 * Tap-to-open-the-app from the https links requires the native universal-link
 * config (apple-app-site-association / assetlinks.json on the domain +
 * ios.associatedDomains / android.intentFilters in app.json) — present as of
 * the link-routing work. The custom `worldguessr://` scheme works without it.
 */

import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import * as Linking from 'expo-linking';
import { router, useRootNavigationState } from 'expo-router';
import { useMultiplayerStore } from '../store/multiplayerStore';
import { wsService } from '../services/websocket';
import { confirmPartyEntry } from '../services/partyEntry';

// Web serves localized copies under a language prefix (pages/en.js, fr.js, ...).
// Strip a leading locale segment so `/fr/daily` routes the same as `/daily`.
const LOCALES = new Set(['en', 'fr', 'es', 'de', 'ru']);

type NavRoute =
  | { kind: 'map'; slug: string }
  | { kind: 'user'; username: string }
  | { kind: 'daily' };

/** First string value of a parsed query param (params can be string | string[]). */
function firstStr(v: unknown): string | null {
  if (typeof v === 'string') return v.length ? v : null;
  if (Array.isArray(v) && typeof v[0] === 'string') return v[0].length ? v[0] : null;
  return null;
}

export function extractPartyCode(url: string | null): string | null {
  if (!url) return null;
  try {
    const { queryParams, path, hostname, scheme } = Linking.parse(url);
    const q = queryParams?.party;
    if (typeof q === 'string' && /^[1-9]\d{5}$/.test(q)) return q;
    // In worldguessr://party/CODE, Expo parses "party" as the host.
    const route = scheme === 'worldguessr' && hostname === 'party' ? 'party/' + path : path;
    return route?.match(/^party\/([1-9]\d{5})\/?$/)?.[1] ?? null;
  } catch {
    // Malformed URL — ignore.
  }
  return null;
}

/**
 * Direct-navigation target for a link (map / profile / daily). Returns null for
 * party links (handled separately via the store) and for the bare home link /
 * anything unrecognised (e.g. the OAuth `?code=` redirect) — those are no-ops.
 */
function extractNavRoute(url: string | null): NavRoute | null {
  if (!url) return null;
  let parsed: ReturnType<typeof Linking.parse>;
  try {
    parsed = Linking.parse(url);
  } catch {
    return null;
  }
  const query = parsed.queryParams ?? {};
  let segments = (parsed.path ?? '').split('/').filter(Boolean);
  if (segments.length && LOCALES.has(segments[0].toLowerCase())) {
    segments = segments.slice(1);
  }

  // Root `/?map=SLUG` (web auto-loads the map; mobile opens its detail screen).
  if (segments.length === 0) {
    const rootMap = firstStr(query.map);
    if (rootMap) return { kind: 'map', slug: rootMap };
    return null;
  }

  switch (segments[0]) {
    case 'map': {
      // `/map/SLUG` or `/map?s=SLUG` (also tolerate `?slug=`).
      const slug = segments[1] ?? firstStr(query.s) ?? firstStr(query.slug);
      return slug ? { kind: 'map', slug } : null;
    }
    case 'user': {
      // `/user/NAME` or `/user?u=NAME`.
      const username = segments[1] ?? firstStr(query.u);
      return username ? { kind: 'user', username } : null;
    }
    case 'daily':
      return { kind: 'daily' };
    default:
      return null;
  }
}

export function useDeepLinkInvite() {
  const navState = useRootNavigationState();
  const navReady = !!navState?.key; // root navigator mounted (false during cold start)
  const verified = useMultiplayerStore((s) => s.verified);
  const joining = useMultiplayerStore((s) => !!s.partyJoin);
  const waitingForReplay = useMultiplayerStore((s) => s.rejoiningGame || s.awaitingPartyReplay);

  const pendingPartyRef = useRef<string | null>(null);
  const pendingNavRef = useRef<NavRoute | null>(null);
  const initialHandled = useRef(false);

  const consumeParty = () => {
    const code = pendingPartyRef.current;
    if (!code) return;
    const st = useMultiplayerStore.getState();
    // A URL can arrive before the foreground listener starts its socket probe.
    if (AppState.currentState !== 'active' || !st.verified || st.rejoiningGame || st.awaitingPartyReplay
      || !wsService.isVerified || wsService.checkingLiveness) return;
    if (st.partyJoin && st.partyJoin.code !== code) return;
    pendingPartyRef.current = null;
    if (st.partyJoin) return;
    confirmPartyEntry(code, (fromGameId) => st.joinPrivateGame(code, true, fromGameId));
  };

  const navigateTo = (route: NavRoute) => {
    switch (route.kind) {
      case 'map':
        router.push({ pathname: '/map/[slug]', params: { slug: route.slug } });
        break;
      case 'user':
        router.push({ pathname: '/user/[username]', params: { username: route.username } });
        break;
      case 'daily':
        router.push('/daily' as any); // typed-routes collision workaround (see home.tsx)
        break;
    }
  };

  useEffect(() => {
    const open = ({ url }: { url: string }) => {
      const code = extractPartyCode(url);
      if (code) {
        pendingNavRef.current = null;
        pendingPartyRef.current = code;
        consumeParty();
        return;
      }
      const route = extractNavRoute(url);
      if (route) {
        pendingPartyRef.current = null;
        if (navReady) navigateTo(route);
        else pendingNavRef.current = route;
      }
    };
    if (!initialHandled.current) {
      initialHandled.current = true;
      const url = Linking.getLinkingURL();
      if (url) open({ url });
    }
    const subscription = Linking.addEventListener('url', open);
    return () => subscription.remove();
  }, [navReady]);

  // A foreground probe can finish without changing the store's verified flag.
  useEffect(() => {
    consumeParty();
    return wsService.onMessage((msg) => {
      if (msg.type === 'timeSync' || msg.type === 'verify') consumeParty();
    });
  }, [verified, waitingForReplay, joining]);

  // Navigator became ready — consume a stashed navigation (cold-start link).
  useEffect(() => {
    if (navReady && pendingNavRef.current) {
      const route = pendingNavRef.current;
      pendingNavRef.current = null;
      navigateTo(route);
    }
  }, [navReady]);
}
