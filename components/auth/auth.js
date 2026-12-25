import { inIframe } from "../utils/inIframe";
import { fetchWithFallback } from "../utils/retryFetch";
import { useEffect, useSyncExternalStore } from "react";
import { claimGuestProgressIfAny, resetClaimGuestProgressState } from "../../utils/claimGuestProgress";

// secret: userDb.secret, username: userDb.username, email: userDb.email, staff: userDb.staff, canMakeClues: userDb.canMakeClues
let session = false;
// null = not logged in
// false = session loading/fetching

// Listeners for session changes
const sessionListeners = new Set();
function notifySessionChange() {
  sessionListeners.forEach(listener => listener(session));
}

/**
 * Publish a session established CLIENT-SIDE — a sign-in — into this shared
 * store, so everything subscribed through useSession() learns about it.
 *
 * WHY THIS EXISTS. `session` above is the one the whole app subscribes to, and
 * until this function there was exactly one way to write it: the verify fetch
 * below, which only runs on a page load that already has a `wg_secret`. A fresh
 * Google sign-in has no page load. It handed its payload to home.js's OWN
 * `useState` copy, so the account UI on that page lit up and every other
 * subscriber went on believing the visitor was signed out — most visibly
 * pages/_app.js, which owns `--site-bg`: an owner signed in and kept the stock
 * background until they refreshed, because refreshing is what finally ran the
 * verify fetch. The account UI updating made it look like the session had
 * landed everywhere, which is exactly why it went unnoticed.
 *
 * Persistence is deliberately NOT here. The three sign-in paths disagree about
 * it — the CrazyGames one has its own secret lifecycle and stores no
 * `wg_secret` — and folding that decision into this function would either
 * change that flow or need a flag to describe it. This publishes; the caller
 * still owns what it keeps.
 */
export function publishSession(token) {
  session = token ? { token } : null;
  notifySessionChange();
}

export function signOut() {
  window.localStorage.removeItem("wg_secret");
  window.localStorage.removeItem("wg_mod_session");
  window.localStorage.removeItem("wg_session_cache");
  // Guest id is cleared alongside the secret so a different account signing
  // in on the same device can't auto-absorb the previous user's orphaned
  // guest progress.
  window.localStorage.removeItem("wg_guest_id");
  // Drop any lingering claim result from this session — otherwise the next
  // sign-in would consume a stale cached result instead of firing a fresh
  // claim for the new guestId.
  resetClaimGuestProgressState();
  session = null;
  notifySessionChange();
  if(window.dontReconnect) {
    return;
  }

  // remove all cookies
  console.log("Removing cookies");
  (function () {
    var cookies = document.cookie.split("; ");
    for (var c = 0; c < cookies.length; c++) {
        var d = window.location.hostname.split(".");
        while (d.length > 0) {
            var cookieBase = encodeURIComponent(cookies[c].split(";")[0].split("=")[0]) + '=; expires=Thu, 01-Jan-1970 00:00:01 GMT; domain=' + d.join('.') + ' ;path=';
            var p = location.pathname.split('/');
            document.cookie = cookieBase + '/';
            while (p.length > 0) {
                document.cookie = cookieBase + p.join('/');
                console.log(cookieBase + p.join('/'));
                p.pop();
            };
            d.shift();
        }
    }
})();

  window.location.reload();
}

export function signIn() {
  console.log("Signing in");


  if(inIframe() && !process.env.NEXT_PUBLIC_GAMEDISTRIBUTION) {
    console.log("In iframe");
    // open site in new window
    const url = window.location.href;
    window.open(url, '_blank');
  }

  // Opens the email + code login modal (home.js owns window.login). Google is
  // a button inside that modal now, so no client id is required to sign in.
  window.login();

}

function subscribeSession(listener) {
  sessionListeners.add(listener);
  return () => sessionListeners.delete(listener);
}

const getSession = () => session;
const getServerSession = () => false;

export function useSession() {
  const current = useSyncExternalStore(subscribeSession, getSession, getServerSession);
  const crazyGuest = typeof window !== "undefined" &&
    window.location.hostname.includes("crazygames") &&
    window.verifyPayload && JSON.parse(window.verifyPayload).secret === "not_logged_in";

  // Pages can set cConfig after mount. Resolve only after React commits,
  // since even a guest or cached session notifies the other subscribers.
  useEffect(() => {
    if (!crazyGuest && current === false) resolveSession();
  });

  return { data: crazyGuest ? null : current };
}

function resolveSession() {
  if(session === false && !window.fetchingSession && (window.cConfig?.authUrl || window.cConfig?.apiUrl)) {
    let secret = null;
    try {

      secret = window.localStorage.getItem("wg_secret");

    } catch (e) {
      console.error(e);
    }
    if(secret) {

    window.fetchingSession = true;

    // Optimistic hydration: render the last verified session instantly while
    // the network verify runs — prod's round-trip (a few hundred ms) was
    // holding the whole logged-in UI (username pill, ELO button) hostage.
    // Every verify outcome below replaces or clears this; the secret match
    // guards against a snapshot from a previously signed-in account.
    try {
      const cached = JSON.parse(window.localStorage.getItem("wg_session_cache"));
      if (cached && cached.username && cached.secret === secret) {
        session = { token: cached };
        notifySessionChange();
      }
    } catch (e) {}

    const authStartTime = performance.now();
    console.log(`[Auth] Starting authentication with retry mechanism (5s timeout, unlimited retries)`);

    fetchWithFallback(
      (window.cConfig?.authUrl || window.cConfig?.apiUrl) + "/api/googleAuth",
      window.cConfig?.apiUrl + "/api/googleAuth",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ secret }),
      },
      'googleAuth',
      {
        timeout: 5000,        // 5 second timeout
        maxRetries: Infinity, // Keep retrying until success
        baseDelay: 1000,      // Start with 1 second delay
        maxDelay: 10000       // Cap delay at 10 seconds
      }
    )
      .then((res) => res.json())
      .then((data) => {
        window.fetchingSession = false;
        const authDuration = (performance.now() - authStartTime).toFixed(0);
        console.log(`[Auth] Authentication successful (took ${authDuration}ms)`);

        if (data.error) {
          console.error(`[Auth] Server error:`, data.error);
          try { window.localStorage.removeItem("wg_session_cache"); } catch (err) {}
          session = null;
          notifySessionChange();
          return;
        }

        if (data.secret) {
          window.localStorage.setItem("wg_secret", data.secret);
          try { window.localStorage.setItem("wg_session_cache", JSON.stringify(data)); } catch (err) {}
          session = {token: data};
          console.log(`[Auth] Session established for user:`, data.username);
          notifySessionChange();
          // Merge any pre-signin guest daily progress into this account
          // regardless of which page the user signed in from. The hook on the
          // Daily screen will see the cached result via the shared helper and
          // surface a toast. Fire-and-forget — failure shouldn't block auth.
          claimGuestProgressIfAny(data.secret).catch(() => {});
        } else {
          console.log(`[Auth] No session data received, user not logged in`);
          try { window.localStorage.removeItem("wg_session_cache"); } catch (err) {}
          session = null;
          notifySessionChange();
        }
      })
      .catch((e) => {
        window.fetchingSession = false;
        const authDuration = (performance.now() - authStartTime).toFixed(0);
        console.error(`[Auth] Authentication failed (took ${authDuration}ms):`, e.message);

        // Clear potentially corrupted session data
        try {
          window.localStorage.removeItem("wg_secret");
          window.localStorage.removeItem("wg_session_cache");
        } catch (err) {
          console.warn(`[Auth] Could not clear localStorage:`, err);
        }

        session = null;
        notifySessionChange();
      });
    } else {
      session = null;
      notifySessionChange();
    }
  }
}

export function getHeaders() {
  let secret = null;
  if(session && session?.token?.secret) {
    secret = session.token.secret;
  } else {
    try {
      secret = window.localStorage.getItem("wg_secret");
    } catch (e) {
      console.error(e);
    }
  }
  if(!secret) {
    return {};
  }
  return {
    Authorization: "Bearer "+secret
  }
}