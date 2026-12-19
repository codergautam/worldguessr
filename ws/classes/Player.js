import validateSecret from "../../serverUtils/validateSecret.js";
import make6DigitCode from "../../serverUtils/make6DigitCode.js";
import isValidTimezone from "../../serverUtils/isValidTimezone.js";
import moment from "moment";
import { disconnectedPlayers, games, players, playersInQueue } from "../../serverUtils/states.js";
import User from "../../models/User.js";
import { getLeague } from "../../components/utils/leagues.js";
import { setElo } from "../../api/eloRank.js";
import { clampRating } from "../../components/utils/eloSystem.js";
import { createUUID } from "../../components/createUUID.js";
import { getActivePlayerCount } from "../../serverUtils/playerCounts.js";
import { QUIZ_PARTIES, isQuizMode } from '../../shared/modes/catalog.js';
import { PARTY_QUIZ_VERSION, QUIZ_GATE_SENTENCE } from '../partyOptions.js';

const messageEncoder = new TextEncoder();
const serverQuizVersion = QUIZ_PARTIES ? PARTY_QUIZ_VERSION : undefined;

export default class Player {
  constructor(ws, id, ip, username=null, accountId=null, gameId=null) {
    this.id = id;
    this.ip = ip;
    this.ws = ws;
    this.username = null;
    this.accountId = null;
    this.gameId = null;
    this.inQueue = false;
    this.lastMessage = 0;
    this.lastTypingPing = 0;
    this.verified = false;
    this.screen = "home";
    this.league = null;

    this.friends = []; // { id (accountId), online, socketId (id), name }
    this.sentReq = [];
    this.receivedReq = [];
    this.allowFriendReq = true;
    this.hideLastSeen = false;
    // Voyager+ ranked preference — see models/User.js. Stored regardless of
    // league; ELIGIBILITY (elo >= voyager floor) is checked where it's used,
    // at queue join, so ranking up/down needs no settings write. True matches
    // the schema default (default-ON, user ruling July 27); guests can never
    // be strict anyway (no elo passes the queue gate).
    this.strictMatchmaking = true;

    this.platform = "empty";
    // Client announced team capability in verify. Pre-rollout web bundles and
    // the mobile app never send the flag, which is what locks them out of
    // team parties / 2v2 duels while those features roll out.
    this.teamSupport = false;
    this.partyQuizVersion = 0;

    this.disconnected = false;
    this.disconnectTime =0;

    // Location ids served to this player in recent duels, oldest first (see
    // shared/locations/repeatGuard.js). Capped at SERVER_CAP = 10 matches,
    // measured at ~1.1KB per player, and it dies with the Player. The
    // matchmaker unions both sides' rings so back-to-back duels cannot land on
    // the same spot. In memory only: nothing about it is persisted or sent.
    this.recentLocs = [];

    // Server-driven duel bot (ws stays null). Gates the tickBots lifecycle
    // sweep + guess driver, and exempts them from human-only paths
    // (player counts, restart-recovery reconnect bookkeeping).
    this.isBot = false;

    // ── RATING V2 ──────────────────────────────────────────────────────────
    // Count of RATED games (see models/User.js). Drives the v2 K schedule, and
    // it is read off this object at match creation so the matchmaker never
    // pays a DB round trip per pairing. 0 is the schema default and the
    // correct value for bots and guests.
    this.ratedGames = 0;
    // Tri-state, and the third state is load-bearing: undefined means "the
    // read is still IN FLIGHT". chooseDuelPairs holds undefined out of pairing
    // for a tick rather than treating it as "not pending" — an unplaced rating
    // in the pool is a garbage match. botUtils.refreshBotEligibility stamps a
    // resolved boolean on EVERY outcome (missing doc / DB error → false).
    this.placementPending = undefined;

    // ── COSMETICS ──────────────────────────────────────────────────────────
    // Equipped items, mirrored in memory so the game roster and the emote
    // ownership check never hit the DB on a hot path. Re-stamped on verify, on
    // reconnect, and by the /cosmetics-updated push endpoint in ws.js.
    this.nameGlow = null;
    this.markerSkin = null;
    // Owned skus (cosmetics.owned). The emote handler checks paid emotes
    // against this; an empty array denies every paid emote, which is the right
    // failure direction.
    this.ownedCosmetics = [];

    this.rejoinCode = createUUID();
  }

  toJSON() {
    return {
      id: this.id,
      ip: this.ip,
      ws: null,
      username: this.username,
      accountId: this.accountId,
      countryCode: this.countryCode,
      gameId: this.gameId,
      inQueue: false,
      lastMessage: this.lastMessage,
      verified: this.verified,
      screen: this.screen,
      friends: this.friends,
      sentReq: this.sentReq,
      receivedReq: this.receivedReq,
      allowFriendReq: this.allowFriendReq,
      strictMatchmaking: this.strictMatchmaking,
      disconnected: this.disconnected,
      disconnectTime: this.disconnectTime,
      rejoinCode: this.rejoinCode,
      partyLoginRequest: this.partyLoginRequest,
      elo: this.elo,
      league: this.league,
      banned: this.banned,
      platform: this.platform,
      teamSupport: this.teamSupport,
      partyQuizVersion: this.partyQuizVersion,
      // Must survive gamestate restarts: a restored bot that loses this flag
      // becomes a permanent zombie (never guesses, never reaped).
      isBot: this.isBot,
      // Same bug class as isBot: a restored player who loses ratedGames drops
      // to 0 and silently gets the K_NEW factor (40) again after every deploy,
      // so a veteran's rating starts swinging like a rookie's. Cosmetics have
      // the milder version of it — a restored player renders with no glow and
      // loses their paid emotes until the next verify.
      ratedGames: this.ratedGames,
      elo2v2: this.elo2v2,
      ratedGames2v2: this.ratedGames2v2,
      nameGlow: this.nameGlow,
      markerSkin: this.markerSkin,
      ownedCosmetics: this.ownedCosmetics,
      // NOT persisted on purpose: placementPending must re-read from the DB
      // after a restart. undefined ("read in flight") is the safe restored
      // value — chooseDuelPairs holds it out until the next queue join stamps
      // a resolved answer.
    }
  }

  static fromJSON(json) {
    const pObj = new Player(null, json.id, json.ip);
    Object.assign(pObj, json);
    return pObj;
  }

  setElo(newElo, gameData) {
    if(!this.accountId) return;
    if(newElo === undefined || newElo === null || isNaN(newElo)) {
      console.error('Invalid ELO value passed to setElo:', newElo, 'for account:', this.accountId);
      return;
    }
    // Keep the in-memory rating on the same floor the DB write enforces —
    // 0 is falsy and would void this player's next ranked queue/matchup.
    // Floors at RATING_FLOOR (100) via clampRating, matching setElo in
    // api/eloRank.js.
    newElo = clampRating(newElo);
    this.elo = newElo;
    this.league = getLeague(newElo).name;

    // MIRROR THE DB $inc, OR THE K SCHEDULE NEVER STEPS.
    //
    // api/eloRank.js setElo() increments `ratedGames` on the document for every
    // rated game. Nothing was incrementing it HERE, and here is what the
    // matchmaker actually reads: ws.js stampRatingV2() takes its K inputs from
    // `p1.ratedGames` / `p2.ratedGames` on these in-memory Player objects,
    // precisely so pairing costs no database round trip.
    //
    // The field was only ever written at verify() and on the reconnect refresh,
    // so it was pinned to its login value for the whole session. A player
    // sitting at 29 rated games who played 100 in one sitting played ALL of
    // them at K_NEW (40) instead of stepping to K_MID at 31 and K_VET at 101 —
    // four times the intended volatility, for as long as the socket stayed up.
    // Migrated veterans backfilled to 70 never reached K_VET without
    // reconnecting.
    //
    // Each side now uses its own K, so a stale counter directly gives THIS
    // player the wrong volatility. The taper depends on this mirror.
    //
    // Placements and bot games do NOT come through here — they book counters
    // via Game.applyUnratedCounters() with rated:false — so this matches the
    // `rated` default in api/eloRank.js: rated unless the caller says otherwise.
    if (gameData?.rated ?? true) {
      this.ratedGames = (Number(this.ratedGames) || 0) + 1;
    }

    const write = setElo(this.accountId, newElo, gameData);

    this.send({
      type: 'elo',
      elo: newElo,
      league: getLeague(newElo)
        });
    return write;
  }
  async partyLogin({ gameId, requestId, secret }) {
    const reply = (error) => this.send({ type: 'partyLogin', gameId, requestId, ok: !error, error });
    const game = games.get(gameId);
    const seat = game?.players[this.id];
    const ws = this.ws;
    const gameCount = game?.gameCount;
    const ownsSeat = () => this.verified && this.gameId === gameId && games.get(gameId) === game
      && seat && game.players[this.id] === seat;
    const committed = () => this.partyLoginRequest?.requestId === requestId && this.partyLoginRequest?.gameId === gameId;
    if (!ownsSeat() || (!committed() && !game.isEditableParty())) return reply('unavailable');
    if (!secret || secret === 'not_logged_in') return reply('invalid');

    let valid;
    try {
      valid = await validateSecret(secret, User);
    } catch {
      if (this.ws === ws && players.get(this.id) === this) reply('retry');
      return;
    }
    if (this.ws !== ws || this.disconnected || players.get(this.id) !== this) return;
    if (!ownsSeat()) return reply('unavailable');
    if (!valid) return reply('invalid');
    const accountId = valid._id.toString();
    if (this.accountId) {
      if (this.accountId !== accountId || !committed()) return reply('conflict');
      reply();
      this.send({ type: 'verify', partyQuizVersion: serverQuizVersion });
      game.sendStateUpdate();
      return;
    }
    if (game.gameCount !== gameCount || !game.isEditableParty()) return reply('unavailable');
    const expired = valid.banType === 'temporary' && valid.banExpiresAt && new Date() >= new Date(valid.banExpiresAt);
    if (!valid.username || valid.pendingNameChange || (valid.banned && !expired)) return reply('restricted');

    // Keep the guest's seat. Check every session before retiring any of them.
    const idle = [];
    for (const p of players.values()) {
      if (p.accountId !== accountId) continue;
      if (games.get(p.gameId)?.players[p.id] || p.pendingDodge || p.inQueue || playersInQueue.has(p.id)
          || (!p.disconnected && p.screen === 'singleplayer')) return reply('conflict');
      idle.push(p);
    }
    for (const p of idle) {
      // Remove first so a synchronous close cannot register a reconnect.
      players.delete(p.id);
      if (p.ws) {
        p.send({ type: 'error', message: 'uac' });
        try { p.ws.close(); } catch {}
        p.ws = null;
      }
    }
    disconnectedPlayers.delete(accountId);
    disconnectedPlayers.delete(this.rejoinCode);
    this.partyLoginRequest = { gameId, requestId };
    return this.finishLogin({}, valid, this.strictMatchmakingRevision ?? 0, game);
  }

  verifyGuest() {
    // guest mode
    this.username = 'Guest #' + make6DigitCode().toString().substring(0, 4);
    this.verified = true;
    this.send({
      type: 'verify',
      partyQuizVersion: serverQuizVersion,
      partyLoginSupported: true,
      guestName: this.username,
      rejoinCode: this.rejoinCode
    });
    this.send({
      type: 'cnt',
      c: getActivePlayerCount()
    })
    // A new session has no game (see handleReconnect's dead-game branch).
    this.send({ type: 'gameShutdown' });
  }

  // onSkipRejoin(player, game): the caller's leave rules (the ranked dodge
  // penalty) for a client that leaves its game through this verify.
  async verify(json, onSkipRejoin) {
    const ws = this.ws;
    const partySeat = () => {
      const game = games.get(this.gameId);
      return game && !game.public && !game.duel && !game.is2v2Lobby && game.players[this.id];
    };
    // Track client platform (max 20 chars, default "empty")
    if (typeof json.platform === 'string' && json.platform.length <= 20) {
      this.platform = json.platform;
    }

    // Monotonic within a session: home.js fires a second verify (session
    // effect) without the flag — that must not demote a client that already
    // announced support. Cross-client demotion happens via the reconnect
    // re-stamp below instead.
    if (json.teamSupport === true) {
      this.teamSupport = true;
    }
    if (json.partyQuizVersion === PARTY_QUIZ_VERSION) this.partyQuizVersion = PARTY_QUIZ_VERSION;

    const handleReconnect = async (dcPlayerId, rejoinCode, accountId = null, resume = null) => {
      const dcPlayer = players.get(dcPlayerId);
      if(dcPlayer && this.ws) {
      const reconnectWs = this.ws;
      const previousWs = dcPlayer.ws;
      const socketRevision = dcPlayer.socketRevision ?? 0;
      // Multiple reconnects can be waiting on the same account lookup. Only
      // adopt while both the incoming socket and the old session still belong
      // to this attempt; a late result must not replace a newer live owner.
      const canReconnect = () => {
        if (this.ws !== reconnectWs || players.get(this.id) !== this) return false;
        const current = games.get(this.gameId);
        if (current && !current.public && !current.duel && !current.is2v2Lobby && current.players[this.id]) return false;
        if (resume && (this.verified || dcPlayer.gameId !== resume.gameId || dcPlayer.partyLoginRequest !== resume)) {
          if (!this.verified) reconnectWs.close();
          return false;
        }
        const sameSession = dcPlayer.ws === previousWs || (!dcPlayer.ws && dcPlayer.disconnected);
        if (players.get(dcPlayerId) !== dcPlayer || !sameSession || (dcPlayer.socketRevision ?? 0) !== socketRevision) {
          this.send({ type: 'error', message: 'uac' });
          reconnectWs.close();
          return false;
        }
        return true;
      };
      const compatibleQuiz = () => {
        const game = games.get(dcPlayer.gameId);
        if (!isQuizMode(game?.mode) || this.partyQuizVersion === PARTY_QUIZ_VERSION) return true;
        // Leave the original seat intact. A guest can start fresh, but a
        // signed-in client must not become a second owner of the account.
        if (!accountId) this.verifyGuest();
        this.send({ type: 'gameJoinError', error: QUIZ_GATE_SENTENCE });
        if (accountId) {
          this.send({ type: 'error', message: 'uac' });
          reconnectWs.close();
        }
        return false;
      };
      if (!compatibleQuiz()) return;

      // They came back inside the grace window, so the dodge latched when their
      // socket closed was a connection blip, not an abandonment. Clear it before
      // anything else can await: the purge charges this latch, and a slow
      // ban-check below must not leave a window where it still looks armed.
      //
      // No exploit here — clearing it requires actually rejoining the game,
      // which is the outcome the dodge penalty exists to encourage.
      dcPlayer.pendingDodge = false;

      // Re-check ban status from database on reconnect
      // This ensures users banned/forced to change name while disconnected are properly blocked
      if (accountId) {
        try {
          // ratedGames / cosmetics / elo are on this select for a reason: a
          // purchase or a rating change that lands MID-SESSION lives only on
          // the Player object, and the reconnect path REPLACES that object's
          // state from this doc. Leaving them off silently reverted a bought
          // glow and reset the K-factor input on the first reconnect.
          const preferenceRevision = dcPlayer.strictMatchmakingRevision ?? 0;
          const freshUserData = await User.findById(accountId).select('banned banType banExpiresAt pendingNameChange countryCode username ratedGames cosmetics elo strictMatchmaking elo2v2 ratedGames2v2');
          if (!canReconnect()) return;
          if (freshUserData) {
            let isBanned = freshUserData.banned;

            // Handle temp ban expiration
            if (freshUserData.banned && freshUserData.banType === 'temporary' && freshUserData.banExpiresAt) {
              if (new Date() >= new Date(freshUserData.banExpiresAt)) {
                isBanned = false;
                User.findByIdAndUpdate(accountId, {
                  banned: false,
                  banType: 'none',
                  banExpiresAt: null
                }).catch(err => console.error('Error auto-unbanning on reconnect:', err));
              }
            }

            dcPlayer.banned = isBanned;
            dcPlayer.pendingNameChange = freshUserData.pendingNameChange;
            dcPlayer.countryCode = freshUserData.countryCode;
            // Re-stamp the username: setName happens over HTTP mid-session
            // (the first-run username modal reloads the page right after), so
            // a Player that verified BEFORE the name was chosen reattaches
            // here still unnamed — and blockUnnamed would keep it out of
            // every game (breaking the parked ?party= auto-join). Guarded so
            // a doc without a name never wipes an existing one.
            if (freshUserData.username) {
              dcPlayer.username = freshUserData.username;
            }
            // Rating + cosmetics re-stamp (same "the DB is the truth on
            // reattach" rule as countryCode/username above). Guarded with ??
            // so a doc predating a field can never wipe a live value.
            dcPlayer.ratedGames = freshUserData.ratedGames ?? dcPlayer.ratedGames ?? 0;
            dcPlayer.elo2v2 = freshUserData.elo2v2 ?? dcPlayer.elo2v2 ?? null;
            dcPlayer.ratedGames2v2 = freshUserData.ratedGames2v2 ?? dcPlayer.ratedGames2v2 ?? 0;
            // A save completed while this read was pending is newer than its snapshot.
            if ((dcPlayer.strictMatchmakingRevision ?? 0) === preferenceRevision) {
              dcPlayer.strictMatchmaking = freshUserData.strictMatchmaking ?? dcPlayer.strictMatchmaking ?? true;
            }
            if (freshUserData.elo !== undefined && freshUserData.elo !== null) {
              dcPlayer.elo = freshUserData.elo;
              dcPlayer.league = getLeague(freshUserData.elo).name;
            }
            if (freshUserData.cosmetics) {
              dcPlayer.nameGlow = freshUserData.cosmetics.equipped?.nameGlow ?? null;
              dcPlayer.markerSkin = freshUserData.cosmetics.equipped?.markerSkin ?? null;
              dcPlayer.ownedCosmetics = freshUserData.cosmetics.owned ?? [];
            }
            // Also set banned if pending name change
            if (dcPlayer.pendingNameChange) {
              dcPlayer.banned = true;
            }
          }
        } catch (err) {
          console.error('Error re-checking ban status on reconnect:', err);
        }
      }

      // Also covers a failed lookup and the guest path with no account read.
      if (!canReconnect() || !compatibleQuiz()) return;
      // remove from disconnected players
      disconnectedPlayers.delete(rejoinCode);
      // set the player's ws to this ws
      if (previousWs) dcPlayer.send({ type: 'error', message: 'uac' });
      this.ws.id = dcPlayerId;
      dcPlayer.ws = this.ws;
      dcPlayer.socketRevision = socketRevision + 1;
      try { previousWs?.close(); } catch {}
      dcPlayer.disconnected = false;
      dcPlayer.disconnectTime = 0;
      dcPlayer.ip = this.ip;
      dcPlayer.platform = this.platform;
      // Re-stamp capability from the CURRENT socket's verify: the same rejoin
      // code can come back from a different bundle (e.g. a stale cached tab
      // reopening after a deploy), and the reused Player must describe the
      // client that is actually attached now.
      dcPlayer.teamSupport = this.teamSupport;
      dcPlayer.partyQuizVersion = this.partyQuizVersion;

      const game = games.get(dcPlayer.gameId);

      if (resume) dcPlayer.send({ type: 'partyLogin', ...resume, ok: true });
      dcPlayer.send({
        type: 'verify',
        partyQuizVersion: serverQuizVersion,
        rejoinGameId: !json.skipRejoin && game?.players[dcPlayer.id] ? game.id : undefined,
        ...(dcPlayer.accountId ? {} : { partyLoginSupported: true, rejoinCode: dcPlayer.rejoinCode, guestName: dcPlayer.username }),
      });
      dcPlayer.send({
        type: 'cnt',
        c: getActivePlayerCount()
      });


      if (game?.players[dcPlayer.id]) {
        if (json.skipRejoin) {
          // Leave old game instead of rejoining (e.g. joining via party link)
          // The same price as the Leave button: this exit must not be free.
          onSkipRejoin?.(dcPlayer, game);
          game.removePlayer(dcPlayer, true);
        } else if ((game.teamGame || game.is2v2Lobby || game.teamDuel) && !this.teamSupport) {
          // A pre-team client reconnecting into a team surface it can't render
          // (stale cached bundle after the rollout deploy, or a pre-unification
          // 2v2 tab surviving a server restart): eject instead of rejoin.
          // removePlayer's gameShutdown tears down any still-mounted game UI;
          // the sentence-as-key toast reads verbatim on clients whose locale
          // tables predate the rollout (their t() falls back to the key).
          game.removePlayer(dcPlayer);
          dcPlayer.send({ type: 'toast', key: 'Play team games on worldguessr.com for now', toastType: 'error' });
        } else {
          // reconnect to game
          game.rejoinGame(dcPlayer);
          // rejoinGame removes the player from a public game that ended.
          if (dcPlayer.gameId) dcPlayer.send({
            type: 'toast',
            toastType: 'success',
            key: 'reconnected',
          });
        }
      } else {
        // The game died while they were away (lobby dissolved into a match,
        // pregame cancel, purge race). This reused Player object is about to
        // become the live session — a dangling id here rides through every
        // future refresh and silently gates all queue/create entries.
        if (dcPlayer.gameId) dcPlayer.gameId = null;
        // No game to return to. A client that kept its game through the
        // drop (the app on its results screen) would otherwise sit in a
        // party that is gone; clients that are not in a game ignore this.
        dcPlayer.send({ type: 'gameShutdown' });
      }

      // destroy this player
    players.delete(this.id);
      return;
      } else {
        disconnectedPlayers.delete(rejoinCode);
      }
    }

        // account verification
        if((!json.secret) ||(json.secret === 'not_logged_in')) {
          if(!this.verified) {
            if(typeof json.rejoinCode === 'string' && json.rejoinCode.includes('-')) {
              // Only accept UUID format rejoinCodes (contain dashes), reject MongoDB ObjectIds
              const dcPlayerId = disconnectedPlayers.get(json.rejoinCode);
              if(dcPlayerId && !players.get(dcPlayerId)?.accountId) {
                await handleReconnect(dcPlayerId, json.rejoinCode);
                return;
              }
              // Race fallback (mirrors the logged-in "uac" path for guests): on a
              // fast refresh the new socket's verify can arrive BEFORE the old
              // socket's close fires, so the old session is still live in `players`
              // and not yet in disconnectedPlayers. Find it by rejoinCode, kick the
              // stale socket, and reconnect to it — otherwise we'd mint a brand-new
              // guest and strand them (e.g. dumped out of a 2v2 lobby to home).
              for (const p of players.values()) {
                if (p.id !== this.id && p.rejoinCode === json.rejoinCode) {
                  // A guest code alone never grants access to an upgraded account.
                  if (p.accountId) {
                    const resume = p.partyLoginRequest;
                    if (!resume || resume.gameId !== json.partyLoginResume?.gameId
                        || resume.requestId !== json.partyLoginResume?.requestId || p.gameId !== resume.gameId) continue;
                    const revision = p.socketRevision;
                    let valid;
                    try {
                      valid = await validateSecret(json.partyLoginResume.secret, User);
                    } catch {
                      // Retry on a fresh socket without discarding the committed seat.
                      if (this.ws === ws && !this.verified && players.get(this.id) === this) ws.close();
                      return;
                    }
                    if (this.ws !== ws || this.verified || players.get(this.id) !== this) return;
                    if (valid?._id.toString() !== p.accountId || players.get(p.id) !== p
                        || p.socketRevision !== revision || p.gameId !== resume.gameId) break;
                    await handleReconnect(p.id, p.accountId, p.accountId, resume);
                    return;
                  }
                  await handleReconnect(p.id, json.rejoinCode);
                  return;
                }
              }
            }

          this.verifyGuest();
        }

        } else {

        if (!this.accountId && partySeat()) return;
        let valid;
        const preferenceRevision = this.strictMatchmakingRevision ?? 0;
        if(json.secret) {
        valid =  await validateSecret(json.secret, User);
        // The socket closed while the lookup ran (an unverified player is
        // deleted on close). A late result must not go on to kick the
        // account's newer, live socket below.
        if (players.get(this.id) !== this || this.ws !== ws || this.disconnected) return;
        if (partySeat() && (!this.accountId || this.accountId !== valid?._id.toString())) return;
        }
        if (valid) {

          // check if the user can be reconnected to previous session
          const dcPlayerId = disconnectedPlayers.get(valid._id.toString());
          if(dcPlayerId) {
            await handleReconnect(dcPlayerId, valid._id.toString(), valid._id.toString());
            return;
          }

          // make sure the user is not already logged in (only on prod)
            for (const p of players.values()) {
              // Repeated verifies arrive on the SAME socket (CG auth listener
              // refires, home.js session effect) — matching our own entry here
              // would uac-kick the player's live connection.
              if (p.id === this.id) continue;
              if (p.accountId === valid._id.toString()) {
                await handleReconnect(p.id, p.accountId, p.accountId);
                // handleReconnect adopted the old session onto this socket and
                // deleted `this` from players. Falling through would verify the
                // orphaned object a second time — and with multiple same-account
                // entries, revive each of them onto this one socket: every extra
                // revival stays flagged connected forever and inflates the
                // online count.
                return;
              }
            }
            return this.finishLogin(json, valid, preferenceRevision);
        } else {
          console.log('failed to login');
          this.send({
            type: 'error',
            message: 'Failed to login',
            failedToLogin: true
          });
          this.ws.close();
          console.log('Failed to login:', this.ip);
        }
      }
  }

  async finishLogin(json, valid, preferenceRevision, party) {
    this.verified = true;
    this.username = valid.username;
    this.accountId = valid._id.toString();
    this.countryCode = valid.countryCode;
    this.elo = valid.elo;
    // Queue joins can arrive immediately after the verify ack, while
    // the last-login write and friend hydration below are still pending.
    // Preserve any preference save completed during this authentication read.
    if ((this.strictMatchmakingRevision ?? 0) === preferenceRevision) {
      this.strictMatchmaking = valid.strictMatchmaking ?? this.strictMatchmaking ?? true;
    }
    // serverUtils/validateSecret.js does a bare findOne with NO
    // .select(), so the whole doc is already here — these are free.
    this.ratedGames = valid.ratedGames ?? 0;
    this.elo2v2 = valid.elo2v2 ?? null;
    this.ratedGames2v2 = valid.ratedGames2v2 ?? 0;
    this.nameGlow = valid.cosmetics?.equipped?.nameGlow ?? null;
    this.markerSkin = valid.cosmetics?.equipped?.markerSkin ?? null;
    this.ownedCosmetics = valid.cosmetics?.owned ?? [];

    // Check ban status - handle temp bans that may have expired
    let isBanned = valid.banned;
    if (valid.banned) {
      // Handle temp ban expiration
      if (valid.banType === 'temporary' && valid.banExpiresAt) {
        if (new Date() >= new Date(valid.banExpiresAt)) {
          // Temp ban has expired - clear it (async, don't wait)
          isBanned = false;
          User.findByIdAndUpdate(valid._id, {
            banned: false,
            banType: 'none',
            banExpiresAt: null
          }).catch(err => console.error('Error auto-unbanning user:', err));
        }
      }
      // Handle legacy bans (banned: true but no banType) - migrate to permanent
      else if (!valid.banType || valid.banType === 'none') {
        User.findByIdAndUpdate(valid._id, {
          banType: 'permanent'
        }).catch(err => console.error('Error migrating legacy ban:', err));
      }
    }
    this.banned = isBanned;

    // Also block users who need to change their name
    this.pendingNameChange = valid.pendingNameChange;
    if (this.pendingNameChange) {
      this.banned = true; // Treat as banned for gameplay purposes
    }

    this.league = getLeague(this.elo).name;
    if (party) {
      const { accountId, username, countryCode, elo, league, nameGlow, markerSkin } = this;
      Object.assign(party.players[this.id], { accountId, username, countryCode, elo, league, nameGlow, markerSkin });
      this.send({ type: 'partyLogin', ...this.partyLoginRequest, ok: true });
    }
    this.send({ type: 'verify', partyQuizVersion: serverQuizVersion });
    if (party) party.sendStateUpdate();
    this.send({ type: 'cnt', c: getActivePlayerCount() });
    // Not on a repeated verify from a socket that is in a game.
    if (!this.gameId) this.send({ type: 'gameShutdown' });

    // Always update lastLogin on verify (lastSeen too — the disconnect
    // handler keeps it fresh afterwards, this covers crash-without-close)
    const updateFields = { lastLogin: Date.now(), lastSeen: Date.now() };

    if (json.tz && isValidTimezone(json.tz)) {
      const existingTimeZone = valid.timeZone;
      let streak = valid.streak;

      const lastLoginUTC = valid.lastLogin;
      const userTimezoneDay = moment().tz(json.tz).startOf('day');
      const lastLoginUserTimezone = moment.tz(lastLoginUTC, existingTimeZone).startOf('day');

      if (userTimezoneDay.diff(lastLoginUserTimezone, 'days') === 1) {
        streak++;
        // Only CONTINUATIONS (2+) get a toast: a 0→1 bump is a fresh
        // start, and the "streak started" toast is gone (removed
        // server-side like streakLost, so old bundles stop showing it
        // too — pure noise on login).
        if (streak > 1) {
          this.send({
            type: 'streak',
            streak
          })
        }
      } else if(userTimezoneDay.diff(lastLoginUserTimezone, 'days') > 1) {
        // Streak still resets, but SILENTLY — no message means no
        // client renders the streakLost toast (removed server-side so
        // old bundles stop showing it too). Greeting a returning
        // player with "you lost your streak" was a kick in the teeth.
        streak = 0;
      }
      if(!valid.firstLoginComplete) {
        // Starts the streak silently — see the no-toast-on-start rule.
        streak = 1;
      }

      updateFields.timeZone = json.tz;
      updateFields.streak = streak;
      updateFields.firstLoginComplete = true;
    }

    await User.updateOne({_id: this.accountId}, updateFields);

    this.friends = valid.friends.map((id)=>({id}));
    this.sentReq = valid.sentReq.map((id)=>({id}));
    this.receivedReq = valid.receivedReq.map((id)=>({id}));

    // `nameGlow` on all three lists costs NOTHING here — these loops
    // already fetch the whole user document, so it is a property read on
    // data that has been in memory all along. For the FRIENDS list this is
    // only the seed: sendFriendsData re-resolves it on every push (live
    // Player for online, the lastSeen lookup for offline), so a friend who
    // equips mid-session updates without either of you reconnecting.
    // The two REQUEST lists keep the value latched here, which is right —
    // they change only when a request is sent or answered, and both of
    // those re-hydrate this block.
    const friendsWithNames = [];
    // player.friends = valid.friends;
    for(let id of valid.friends) {
      id = id.toString();
      const user = await User.findById(id);
      if(user && user.username) {
        friendsWithNames.push({name: user.username, id, nameGlow: user.cosmetics?.equipped?.nameGlow ?? null});
      }
    }
    this.friends = friendsWithNames;

    const sentReqWithNames = [];
    for(let id of valid.sentReq) {
      id = id.toString();
      const user = await User.findById(id);
      if(user && user.username) {
        sentReqWithNames.push({name: user.username, id, nameGlow: user.cosmetics?.equipped?.nameGlow ?? null});
      }
    }
    this.sentReq = sentReqWithNames;

    const receivedReqWithNames = [];
    for(let id of valid.receivedReq) {
      id = id.toString();
      const user = await User.findById(id);
      if(user && user.username) {
        receivedReqWithNames.push({name: user.username, id, nameGlow: user.cosmetics?.equipped?.nameGlow ?? null});
      }
    }
    this.receivedReq = receivedReqWithNames;

    this.allowFriendReq = valid.allowFriendReq;
    this.hideLastSeen = !!valid.hideLastSeen;
  }

  send(json, encodedBytes) {
    if(!this.ws) return;
    if(this.disconnected) return;
    try {
      // Shared messages can reuse their UTF-8 bytes with the same text opcode.
      this.ws.send(encodedBytes ?? messageEncoder.encode(JSON.stringify(json)));
    } catch(e) {
      console.log('Error sending message to player', this.id, e.message, json);

      // if the error is invalid access error, close the connection
      if(e.message.includes('Invalid access of closed')) {
        console.log('Closing ws due to invalid access error');
        this.disconnected = true;
        this.disconnectTime = Date.now();
        disconnectedPlayers.set(this.accountId||this.rejoinCode, this.id);

      }
    }
  }
  setScreen(screen) {
    const validScreens = ["home", "singleplayer", "multiplayer"];
    if(validScreens.includes(screen)) {
      this.screen = screen;
    }
  }
  // async (DB reads for last-seen), but every call site is fire-and-forget —
  // the whole body is try/caught so a DB blip can never become an
  // unhandledRejection.
  async sendFriendData() {
  if(!this.accountId) {
    return;
  }

  try {
  let friends = this.friends;

  // check if online — only a LIVE socket counts. Disconnected players linger
  // in `players` for the ~30s rejoin grace window with disconnected=true and
  // must not read as online (they can't receive invites either way).
  for(const f of friends) {
    const player = Array.from(players.values()).find((p) => p.accountId === f.id && !p.disconnected);
    if(player) {
      f.online = true;
      f.socketId = player.id;
      // Live copy beats the verify-time seed: an online friend's Player is
      // what /cosmetics-updated/ writes to, so an equip they make right now
      // shows up on your friends list at the next push.
      f.nameGlow = player.nameGlow ?? null;
    } else {
      f.online = false;
      f.socketId = null;
    }
  }

  // "Offline · last seen X ago": read offline friends' lastSeen fresh from the
  // DB — it's written on every disconnect (ws.js close) and verify, so it stays
  // accurate no matter how long ago they left (the in-memory friend objects
  // hydrated at OUR verify would go stale). Friends who opted out
  // (hideLastSeen, profile setting) just read as plain offline — enforced here
  // so their timestamp never leaves the server.
  const offlineFriends = friends.filter((f) => !f.online);
  if (offlineFriends.length > 0) {
    // .lean() is load-bearing: hydration applies schema defaults, so a dormant
    // user with no stored lastLogin would read as Date.now() and show
    // "last seen just now". Lean returns only what's actually stored.
    // One more projected field on a query this block already makes: an offline
    // friend's equipped glow, refreshed on every push so the list never shows a
    // sku they took off days ago. hideLastSeen deliberately does NOT gate it —
    // that setting hides PRESENCE, and a cosmetic is public on every board and
    // profile in the app.
    const docs = await User.find({ _id: { $in: offlineFriends.map((f) => f.id) } })
      .select('lastSeen hideLastSeen lastLogin cosmetics.equipped.nameGlow')
      .lean();
    const docById = new Map(docs.map((d) => [d._id.toString(), d]));
    for (const f of offlineFriends) {
      const doc = docById.get(f.id);
      f.nameGlow = doc?.cosmetics?.equipped?.nameGlow ?? null;
      // Real presence stamps only: disconnect stamp → last session start.
      // A user with neither just shows plain "Offline" — created_at is NOT a
      // fallback (account age masquerading as presence would be a lie).
      const seen = doc && !doc.hideLastSeen ? (doc.lastSeen || doc.lastLogin) : null;
      f.lastSeen = seen ? new Date(seen).getTime() : null;
    }
  }
  // online friends have nothing to show — never leave a stale value behind
  for (const f of friends) {
    if (f.online) f.lastSeen = null;
  }

  const data = {
    type: 'friends',
    friends,
    sentRequests: this.sentReq,
    receivedRequests: this.receivedReq,
    // Own account-settings values: the authoritative echo the settings UIs
    // reconcile against (in-memory copies only change AFTER a DB write sticks,
    // and every set* attempt — accepted or rejected — triggers this push).
    allowFriendReq: this.allowFriendReq,
    hideLastSeen: this.hideLastSeen,
    strictMatchmaking: this.strictMatchmaking
  };
  this.send(data);
  } catch (e) {
    console.error('Error sending friend data', this.id, e?.message || e);
  }
}

}
