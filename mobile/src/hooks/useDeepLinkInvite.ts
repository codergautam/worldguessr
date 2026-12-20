// Expo Router owns screen links via +native-intent. Party invitations need
// a verified socket first, then home.tsx opens the lobby after we join.
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import * as Linking from 'expo-linking';
import { useMultiplayerStore } from '../store/multiplayerStore';
import { wsService } from '../services/websocket';
import { confirmPartyEntry } from '../services/partyEntry';

function parseInvite(url: string | null): { code?: string; opensScreen?: boolean } {
  if (!url) return {};
  try {
    const { queryParams, path, hostname, scheme } = Linking.parse(url);
    const q = queryParams?.party;
    if (typeof q === 'string' && /^[1-9]\d{5}$/.test(q)) return { code: q };
    // In worldguessr://party/CODE, Expo parses the first segment as the host.
    const route = scheme === 'worldguessr' && hostname ? hostname + '/' + (path ?? '') : path ?? '';
    const code = route.match(/^party\/([1-9]\d{5})\/?$/)?.[1];
    if (code) return { code };

    // A newer screen link supersedes a queued join. Ignore auth callbacks.
    const screen = route.replace(/^(en|fr|es|de|ru)(\/|$)/i, '');
    return { opensScreen: /^(map|user|daily)(\/|$)/.test(screen) || (!screen && !!queryParams?.map) };
  } catch {
    // Malformed URL — ignore.
    return {};
  }
}

export function extractPartyCode(url: string | null): string | null {
  return parseInvite(url).code ?? null;
}

export function useDeepLinkInvite() {
  const verified = useMultiplayerStore((s) => s.verified);
  const joining = useMultiplayerStore((s) => !!s.partyJoin);
  const waitingForReplay = useMultiplayerStore((s) => s.rejoiningGame || s.awaitingPartyReplay);

  const pendingPartyRef = useRef<string | null>(null);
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

  useEffect(() => {
    const open = ({ url }: { url: string }) => {
      const { code, opensScreen } = parseInvite(url);
      if (code) {
        pendingPartyRef.current = code;
        consumeParty();
      } else if (opensScreen) {
        pendingPartyRef.current = null;
      }
    };
    if (!initialHandled.current) {
      initialHandled.current = true;
      const url = Linking.getLinkingURL();
      if (url) open({ url });
    }
    const subscription = Linking.addEventListener('url', open);
    return () => subscription.remove();
  }, []);

  // A foreground probe can finish without changing the store's verified flag.
  useEffect(() => {
    consumeParty();
    return wsService.onMessage((msg) => {
      if (msg.type === 'timeSync' || msg.type === 'verify') consumeParty();
    });
  }, [verified, waitingForReplay, joining]);
}
