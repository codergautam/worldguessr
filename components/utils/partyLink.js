import { getPlatform, isCrazyGamesHost } from "./getPlatform";
import { inIframe } from "./inIframe";
import { isQuizMode } from "../../shared/modes/catalog.js";

// Single home for party invite-link helpers. Every surface that shares a
// lobby copies the same thing: a joinable link (not a raw code).

// CoolMath/Poki/6x embeds can't open external links (and the 6x zip has no
// stable ?party= URL of its own) → share the raw code there; CrazyGames uses
// its SDK invite link; everywhere else a ?party= URL.
// GameDistribution shares the code too: its zip runs on the portal's file
// host, so a ?party= URL built from that origin opens nothing.
// Exported so copy toasts can say "code" vs "link" to match what was shared.
export const SHARES_CODE_ONLY =
  process.env.NEXT_PUBLIC_COOLMATH === "true" ||
  process.env.NEXT_PUBLIC_POKI === "true" ||
  process.env.NEXT_PUBLIC_6X === "true" ||
  process.env.NEXT_PUBLIC_GAMEDISTRIBUTION === "true";

// Invite buttons, links and QR codes all use the same join rules. A disconnected
// player still occupies a seat until the server removes them from the roster.
export function partyInviteStatus(game, is2v2 = game?.is2v2Lobby) {
  const seatCount = game?.maxPlayers ?? (is2v2 ? 2 : Infinity);
  const partyFull = (game?.players?.length ?? 0) >= seatCount;
  const canShare = !!game?.code && game.public === false && !game.locked && !partyFull
    && (!isQuizMode(game.mode) || game.state === "waiting");
  return { seatCount, partyFull, canShare };
}

export function canShowPartyQr(inCrazyGames) {
  if (inCrazyGames || isCrazyGamesHost() || inIframe()) return false;
  const platform = getPlatform();
  return platform === "worldguessr" ||
    (process.env.NODE_ENV === "development" && ["localhost", "127.0.0.1", "[::1]"].includes(platform));
}

export function getPartyLink(code, inCrazyGames) {
  if (SHARES_CODE_ONLY) {
    return code;
  }
  if (inCrazyGames) {
    try {
      const link = window.CrazyGames.SDK.game.showInviteButton({ code });
      if (link) return link;
    } catch (e) {}
  }
  const domain = process.env.NEXT_PUBLIC_DOMAIN || window.location.origin;
  return `${domain}?party=${code}`;
}

export async function copyToClipboard(text) {
  // Prefer the modern Clipboard API when available.
  if (typeof navigator !== "undefined" && navigator?.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {}
  }

  // Fallback for browsers/environments where clipboard API is unavailable.
  if (typeof document !== "undefined") {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();

    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch (e) {
      copied = false;
    }

    document.body.removeChild(textarea);
    return copied;
  }

  return false;
}

// Copy the shareable invite link for a lobby code; returns whether it copied.
export async function copyPartyLink(code, inCrazyGames) {
  return copyToClipboard(String(getPartyLink(code, inCrazyGames)));
}
