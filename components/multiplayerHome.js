import { useEffect, useRef, useState } from "react"
import BannerText from "./bannerText"
import PartyLobby from "./partyLobby";
import QueueScreen from "./queueScreen";
import { useTranslation } from '@/components/useTranslations'
import PartyModal from "./partyModal";

// Thin router for the multiplayer screen's pre-game states:
// connection banners → queue banners → one shared dim container hosting the
// join-code card / PartyLobby card.
// In-round UI (leaderboard, round-over) is mounted from gameUI, not here.
export default function MultiplayerHome({ pendingPartyLink, ws, setWs, multiplayerError, multiplayerState, setMultiplayerState, session, handleAction, partyModalShown, setPartyModalShown, selectCountryModalShown, setSelectCountryModalShown, inCrazyGames, openFriends }) {

    const { t: text } = useTranslation("common");

    const [editField, setEditField] = useState();
    const [gameOptions, setGameOptions] = useState({
        showRoadName: true, // rate limit fix: showRoadName true
        nm: false,
        npz: false
    });

    // ── QUEUE DERIVATIONS + EXIT MACHINERY ──────────────────────────────────
    // ABOVE the early returns below, and it must stay there: this block holds
    // hooks, and a component that early-returns before some of its hooks
    // crashes React the moment a connection flap changes which path renders.
    // Everything here is cheap — plain derivations, two refs, one state that
    // changes twice per match.

    const is2v2Queue = multiplayerState?.gameQueued === "2v2";
    // public === false, not !public: hollow rejoin roster broadcasts omit the
    // boolean, and undefined reading as "private" paints a phantom PartyLobby
    // over ghost game state.
    const inWaitingLobby = multiplayerState?.inGame
        && multiplayerState?.gameData?.state === "waiting"
        && multiplayerState?.gameData?.public === false;
    // A game began: the lobby keeps its last frame for a short fade over the
    // countdown instead of vanishing in one frame. Leaving the party does not.
    const lobbyFrameRef = useRef(null);
    const [, setLobbyExitDone] = useState(0);
    const lobbyLeaving = !inWaitingLobby && !!lobbyFrameRef.current && !!multiplayerState?.inGame
        && ["getready", "guess"].includes(multiplayerState?.gameData?.state);
    if (inWaitingLobby) lobbyFrameRef.current = multiplayerState;
    else if (!lobbyLeaving) lobbyFrameRef.current = null;
    useEffect(() => {
        if (!lobbyLeaving) return;
        const id = setTimeout(() => {
            lobbyFrameRef.current = null;
            setLobbyExitDone((n) => n + 1);
        }, 300);
        return () => clearTimeout(id);
    }, [lobbyLeaving]);
    // Stage 1 of 2v2 matchmaking (teammate search) renders INSIDE the lobby
    // card — the empty seat becomes the searching indicator. The queue screen
    // is stage 2 (opponent search) only. Falls back to the banner if the
    // lobby data is somehow gone.
    const teammateSearch = is2v2Queue
        && multiplayerState?.queueStage === "teammate"
        && inWaitingLobby;
    // Which queue screen to show, if any. gameQueued's own values
    // ('publicDuel' | 'unrankedDuel' | '2v2') travel straight through as both
    // the mode prop and the CSS modifier suffix.
    const rawQueueMode = (is2v2Queue && !teammateSearch)
        ? '2v2'
        : (!is2v2Queue && multiplayerState?.gameQueued)
            ? multiplayerState.gameQueued
            : null;

    // ── MATCH-FORMING BRIDGE ────────────────────────────────────────────────
    // A matchmade duel reaches this client as TWO messages: addPlayer's join
    // payload (state 'waiting' — and processing it clears gameQueued) and,
    // one server beat later, start()'s 'getready'. Dropping the queue screen
    // on the first message left NEITHER veil on screen for the gap, so the
    // background flashed light and then snapped dark when the duel intro
    // mounted (user report Aug 14). The queue screen therefore stays up,
    // FROZEN on its last queued frame, until the game actually starts; the
    // exit ghost below then dissolves it over the intro as designed.
    //
    // DUELS ONLY (`public === true && duel === true`): ranked 1v1 and
    // matchmade 2v2 both call start() in the same server tick that seated the
    // players, so the bridge is momentary by construction. Unranked joins a
    // public non-duel round that can legitimately sit in 'waiting' — freezing
    // a queue clock over that would look broken, so it keeps its banner. The
    // private party lobby can never match: it is public === false, and hollow
    // rejoin broadcasts that omit `public` fail the === true test too.
    //
    // The ref survives only across this bridge — it dies the moment the game
    // starts, ends, or stops being a waiting matchmade duel — so it can never
    // resurrect the queue screen over a later lobby.
    const bridgeModeRef = useRef(null);
    if (multiplayerState?.gameQueued) {
        if (rawQueueMode) bridgeModeRef.current = rawQueueMode;
    } else if (!multiplayerState?.inGame || multiplayerState?.gameData?.state !== 'waiting') {
        bridgeModeRef.current = null;
    }
    const inBridge = !multiplayerState?.gameQueued
        && multiplayerState?.inGame
        && multiplayerState?.gameData?.state === 'waiting'
        && multiplayerState?.gameData?.public === true
        && multiplayerState?.gameData?.duel === true
        && !!bridgeModeRef.current;
    const queueMode = rawQueueMode || (inBridge ? bridgeModeRef.current : null);

    // Keep the same queue mounted through assignment and its fade. An
    // instant match can interrupt the entrance before the queue is visible.
    // Remounting a full-opacity exit copy then flashes it over VS.
    const queueSnapRef = useRef(null);
    if (rawQueueMode) queueSnapRef.current = multiplayerState;
    const [lastQueueMode, setLastQueueMode] = useState(null);
    const gameStarting = !!(multiplayerState?.inGame && multiplayerState?.gameData?.state
        && multiplayerState.gameData.state !== "waiting");
    const visibleQueue = queueMode || (gameStarting ? lastQueueMode : null);
    useEffect(() => {
        if (queueMode || !gameStarting) {
            setLastQueueMode(queueMode);
            return;
        }
        if (!lastQueueMode) return;
        const id = setTimeout(() => setLastQueueMode(null), 320);
        return () => clearTimeout(id);
    }, [queueMode, gameStarting, lastQueueMode]);

    if (multiplayerError) {
        return (
            <div className="multiplayerHome">
                <BannerText position={"auto"} text={text("connectionLost")} shown={true} hideCompass={true} />
            </div>
        )
    }

    // Distinguish the three reasons we might be on this screen with no
    // active game/queue/lobby:
    //   1. WS still establishing/verifying (initial load, esp. ?party= deep
    //      links that call setScreen("multiplayer") before the WS handshake
    //      completes) → show "Connecting…", not "Connection Lost".
    //   2. A join request is in flight — we already sent joinPrivateGame and
    //      are waiting for the server to echo back inGame=true → also
    //      "Connecting…", since this is a healthy in-progress action.
    //   3. Genuinely disconnected → "Connection Lost".
    const inActiveSession = multiplayerState?.inGame
        || multiplayerState?.lobbyIntent
        || multiplayerState?.gameQueued
        || multiplayerState?.nextGameQueued;
    const joinInFlight = pendingPartyLink || !!multiplayerState?.joinOptions?.progress;
    const isHandshaking = !multiplayerState?.connected
        || multiplayerState?.connecting
        || !multiplayerState?.verified;

    if (!inActiveSession) {
        if (isHandshaking || joinInFlight) {
            return (
                <div className="multiplayerHome multiplayerHome--connecting">
                    <BannerText position={"auto"} text={`${text("connecting")}...`} shown={true} hideCompass={true} />
                </div>
            )
        }
        return (
            <div className="multiplayerHome">
                <BannerText position={"auto"} text={text("connectionLost")} shown={true} hideCompass={true} />
            </div>
        )
    }

    // (is2v2Queue / inWaitingLobby / teammateSearch / queueMode and the whole
    // queue exit machinery live ABOVE the early returns — they hold hooks.)
    const lobbyIntent = multiplayerState?.lobbyIntent;
    const showJoinCard = multiplayerState.connected
        && !multiplayerState.inGame
        && !multiplayerState.gameQueued
        && lobbyIntent === 'join';
    // Creator pressed 2v2 / Create Party and the server's `game` message
    // hasn't landed yet → show the lobby's disabled pending shell instantly.
    const pendingCreateShell = !multiplayerState.inGame
        && !multiplayerState.gameQueued
        && (lobbyIntent === 'party' || lobbyIntent === '2v2');
    // The settings modal only means something while the user is (or is
    // becoming) the HOST of a private party. Gate `shown` on that context —
    // not just the partyModalShown flag — so a stale flag (e.g. armed when a
    // disconnect tore the party down mid-edit; no teardown path resets it)
    // can never ambush an unrelated later screen (2v2 lobby, duel queue).
    const partyEditContext = (pendingCreateShell && lobbyIntent === 'party')
        || (inWaitingLobby
            && multiplayerState.gameData?.host
            && !multiplayerState.gameData?.is2v2Lobby);

    return (
        <div className={`multiplayerHome g2_slide_in ${!["waiting"].includes(multiplayerState?.gameData?.state) ? "inGame" : ""}`}>

            {/* One screen for all three queues. `mode` is gameQueued's own
                string, reused verbatim as the CSS modifier — a second
                ranked/unranked vocabulary would need mapping both ways.
                2v2 stage 1 is excluded here on purpose: the teammate search
                renders inside the lobby card below (as it does on mobile), so
                the player keeps the roster and the Cancel button in view.
                No in-queue Cancel (user ruling): the navbar back button is the
                single exit for every mode. */}
            {visibleQueue && (
                <QueueScreen
                    key={visibleQueue}
                    mode={visibleQueue}
                    multiplayerState={rawQueueMode ? multiplayerState : queueSnapRef.current}
                    signedIn={!!session?.token?.secret}
                    exiting={!queueMode}
                />
            )}

            {/* `!inBridge`: a matchmade duel's momentary 'waiting' beat is the
                bridge above, still wearing the queue screen — this banner is
                for games that genuinely sit in a public waiting lobby. */}
            {!multiplayerState.gameQueued && !inBridge && (
                <BannerText position={"auto"} text={`${text("waiting")}...`} shown={multiplayerState.inGame && multiplayerState.gameData?.state === "waiting" && multiplayerState.gameData?.public} />
            )}

            {/* Share the same dim through join, lobby, team search and cancel.
                Remounting it would flash the undimmed photo on every swap. */}
            {(showJoinCard || inWaitingLobby || pendingCreateShell || queueMode === '2v2') && (
                <div className={`join-party-container${queueMode === '2v2' ? ' join-party-container--queue' : ''}`}>
                    {showJoinCard && (
                        <div className="join-party-card">
                            <h2 className="join-party-title">{text("joinGame")}</h2>

                            <div className="join-party-form">
                                <div className="join-party-input-group">
                                    <input
                                        type="text"
                                        inputMode="numeric"
                                        pattern="[0-9]*"
                                        autoComplete="off"
                                        className="join-party-input"
                                        placeholder={text("gameCode")}
                                        value={multiplayerState.joinOptions.gameCode || ""}
                                        onChange={(e) => setMultiplayerState((prev) => ({
                                            ...prev,
                                            joinOptions: {
                                                ...prev.joinOptions,
                                                error: false,
                                                // a pasted invite link gives its code; anything else, its digits
                                                gameCode: (/party=(\d{6})/.exec(e.target.value)?.[1] ?? e.target.value.replace(/\D/g, "")).slice(0, 6)
                                            }
                                        }))}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' && multiplayerState?.joinOptions?.gameCode?.length === 6 && !multiplayerState?.joinOptions?.progress) {
                                                handleAction("joinPrivateGame", multiplayerState.joinOptions.gameCode);
                                            }
                                        }}
                                    />
                                    <button
                                        className="join-party-button"
                                        disabled={multiplayerState?.joinOptions?.gameCode?.length !== 6 || multiplayerState?.joinOptions?.progress}
                                        onClick={() => handleAction("joinPrivateGame", multiplayerState?.joinOptions?.gameCode)}
                                    >
                                        {multiplayerState?.joinOptions?.progress ? "..." : text("go")}
                                    </button>
                                </div>

                                {multiplayerState?.joinOptions?.error && (
                                    <div className="join-party-error">
                                        {multiplayerState.joinOptions.error}
                                    </div>
                                )}
                            </div>
                        </div>
                    )}
                    {(inWaitingLobby || pendingCreateShell || lobbyLeaving) && (
                        <PartyLobby
                            multiplayerState={lobbyLeaving ? lobbyFrameRef.current : multiplayerState}
                            leaving={lobbyLeaving}
                            handleAction={handleAction}
                            onEditOptions={field => {
                                setEditField(field);
                                setSelectCountryModalShown(field === 'map');
                                setPartyModalShown(true);
                            }}
                            openFriends={openFriends}
                            inCrazyGames={inCrazyGames}
                            session={session}
                        />
                    )}
                </div>
            )}

            <PartyModal editField={editField} selectCountryModalShown={selectCountryModalShown} setSelectCountryModalShown={setSelectCountryModalShown} ws={ws} setWs={setWs} multiplayerError={multiplayerError} multiplayerState={multiplayerState} setMultiplayerState={setMultiplayerState} session={session} handleAction={handleAction} gameOptions={gameOptions} setGameOptions={setGameOptions} onClose={() => { setEditField(undefined); setPartyModalShown(false); }} shown={partyModalShown && partyEditContext} />

        </div>
    )
}
