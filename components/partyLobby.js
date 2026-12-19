import { useState, useEffect, useRef } from 'react';
import NextImage from 'next/image';
import { useTranslation } from '@/components/useTranslations';
import { FaLink, FaUserPlus, FaPlus, FaBolt, FaArrowRightToBracket, FaPlay, FaCrown, FaPen, FaEye, FaEyeSlash, FaXmark, FaShuffle, FaEarthAmericas, FaLayerGroup, FaStopwatch, FaLocationCrosshairs, FaChevronRight, FaChevronLeft, FaLock, FaLockOpen, FaQrcode } from 'react-icons/fa6';
import { toast } from 'react-toastify';
import UsernameWithFlag from './utils/usernameWithFlag';
import CountryFlag from './utils/countryFlag';
import { getLeague } from './utils/leagues';
import { canShowPartyQr, copyPartyLink, getPartyLink, partyInviteStatus, SHARES_CODE_ONLY } from './utils/partyLink';
import { asset } from '@/lib/basePath';
import Modal from './ui/Modal';
import InviteFriendsModal from './inviteFriendsModal';
import QrCode from './ui/QrCode';
import styles from '@/styles/partyLobby.module.css';
import { MODE_LABEL_KEYS } from './modes/quizClient';
import { partyQuizLabels, partyQuizOf, partyStartStatus } from '../shared/modes/party';
import { regionLabel } from '../shared/modes/client';
import PartyGameTile from './partyGameTile';
import nameFromCode from './utils/nameFromCode';

// The one lobby card for every private pre-game screen. A party waiting room
// and a 2v2 staging lobby are the same server object (a private waiting-state
// Game). In ranked 2v2 the second seat offers ways to pair up before search.
//
// Renders instantly as a disabled "pending shell" while the server creates the
// lobby. Only creators ever see the shell (joiners arrive through the join
// screen and only land here once gameData exists), so the shell may present
// host controls; once gameData lands, only the server's `host` flag decides.
export default function PartyLobby({ multiplayerState, handleAction, onEditOptions, inCrazyGames, session, leaving = false }) {
  const { t: text, lang } = useTranslation("common");

  // Streamer mode: mask the code on screen while keeping it copyable.
  const [codeHidden, setCodeHidden] = useState(false);
  const [inviteCode, setInviteCode] = useState(null);

  const qrDrag = useRef(null);

  // Kick confirmation modal. The target survives closing so the message
  // doesn't blank out mid fade-out animation.
  const [kickTarget, setKickTarget] = useState(null);
  const [kickModalOpen, setKickModalOpen] = useState(false);

  // Host-transfer confirmation modal, same lifecycle discipline as kick.
  const [transferTarget, setTransferTarget] = useState(null);
  const [transferModalOpen, setTransferModalOpen] = useState(false);

  const gameData = multiplayerState?.gameData;
  const pending = !gameData?.code;
  const host = pending || !!gameData?.host;
  const is2v2 = multiplayerState?.lobbyIntent === '2v2' || !!gameData?.is2v2Lobby;
  // Stage 1 of 2v2 matchmaking lives inside this card: the empty seat turns
  // into the teammate-search indicator and Find Match becomes Cancel.
  const teammateSearch = multiplayerState?.gameQueued === '2v2'
    && multiplayerState?.queueStage === 'teammate';

  // "Queueing in 3…" — the server stamps the lobby state with the remaining
  // ms before it auto-queues (post-pairing preview / pregame-cancel regroup).
  const autoQueueInMs = multiplayerState?.gameData?.autoQueueInMs;
  const [queueCountdown, setQueueCountdown] = useState(null);
  useEffect(() => {
    if (autoQueueInMs == null) { setQueueCountdown(null); return; }
    const deadline = Date.now() + autoQueueInMs;
    // Clamp to 1: the handoff to the queue screen replaces "0".
    const tick = () => {
      const left = deadline - Date.now();
      // The server drives the handoff; 3s past the deadline the stamp is dead
      // (dropped transition / stale state) — free the button instead of
      // painting a disabled "Queueing in 1…" forever. Find Match re-queues
      // idempotently, so re-pressing is a safe recovery.
      if (left < -3000) { setQueueCountdown(null); return; }
      setQueueCountdown(Math.max(1, Math.ceil(left / 1000)));
    };
    tick();
    const iv = setInterval(tick, 200);
    return () => clearInterval(iv);
  }, [autoQueueInMs]);

  const myName = session?.token?.username || multiplayerState?.guestName || text("you");
  const players = pending
    ? [{ id: 'self', username: myName, countryCode: null, host: true }]
    : (gameData?.players || []);
  // Pending shell: myId must match the placeholder row's 'self' id or the
  // "(You)" tag never renders on the creator's own row.
  const myId = gameData?.myId ?? (pending ? 'self' : undefined);

  const { seatCount, partyFull, canShare } = partyInviteStatus(gameData, is2v2);
  const emptySeats = seatCount <= 4 ? Math.max(0, seatCount - players.length) : 0;
  const inviteBlocked = gameData?.locked ? text("partyLocked") : partyFull ? text("gameIsFull") : null;

  // Only main-site party hosts can show a QR invite. Hide it in streamer
  // mode and whenever the party cannot accept a join.
  const qrOffered = host && !is2v2 && canShowPartyQr(inCrazyGames);
  const qrCode = qrOffered && canShare && !codeHidden ? gameData.code : null;
  const qrLink = qrCode ? getPartyLink(qrCode, inCrazyGames) : null;
  const generatingBlocked = pending || !(gameData?.ready ?? (gameData?.rounds <= gameData?.generated));
  const quiz = partyQuizOf(gameData?.mode);
  const signedIn = !!session?.token?.secret;
  const canInvite = signedIn && canShare && !teammateSearch && !leaving;
  const inviteOpen = canInvite && inviteCode === gameData.code;
  useEffect(() => {
    if (!inviteOpen) setInviteCode(null);
  }, [inviteOpen]);

  // ── Intra-party team mode. All team UI is gated !is2v2 && !pending so the
  // 2v2 staging lobby and the create shell stay pixel-identical.
  const teamGame = !is2v2 && !pending && !!gameData?.teamGame;
  const teamA = teamGame ? players.filter((p) => p.team === 'a') : [];
  const teamB = teamGame ? players.filter((p) => p.team === 'b') : [];
  // Server invariant says this is always empty — render defensively anyway so
  // no payload ordering can ever drop a player from the roster.
  const unassigned = teamGame ? players.filter((p) => p.team !== 'a' && p.team !== 'b') : [];
  const { enoughPlayers, teamBlocked } = partyStartStatus(players, teamGame);
  const canMove = (p) => !!(host || (gameData?.allowTeamPick && p.id === myId));

  // Pulse the row that just switched columns (optimistic move or broadcast).
  const [movedIds, setMovedIds] = useState(() => new Set());
  const prevTeamsRef = useRef({});
  const teamFingerprint = players.map((p) => `${p.id}:${p.team ?? ''}`).join(',');
  useEffect(() => {
    const cur = {};
    for (const p of players) cur[p.id] = p.team;
    const moved = Object.keys(cur).filter(
      (id) => prevTeamsRef.current[id] && cur[id] && prevTeamsRef.current[id] !== cur[id]
    );
    prevTeamsRef.current = cur;
    if (moved.length) {
      setMovedIds(new Set(moved));
      const t = setTimeout(() => setMovedIds(new Set()), 450);
      return () => clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamFingerprint]);

  const gameRow = useRef(null);
  useEffect(() => {
    const row = gameRow.current;
    if (!row) return;
    // Keep the centered lobby steady when settings wrap onto another line.
    const observer = new ResizeObserver(([entry]) => {
      row.parentElement.style.height = entry.contentRect.height + 'px';
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, [is2v2]);

  // One row renderer for the classic roster, the team columns, and the
  // defensive unassigned strip — same name/you/crown/kick furniture, plus a
  // move chevron in team mode for whoever may move this player.
  const renderPlayerRow = (p, { compact = false, unassigned: isUnassigned = false } = {}) => (
    <div
      key={p.id}
      className={`party-lobby__player ${compact ? 'party-lobby__player--compact' : ''} ${movedIds.has(p.id) ? 'party-lobby__player--moved' : ''}`}
    >
      {/* wg-glow-room: this row clips (globals.scss) and an unrelieved clip
          shears an equipped halo flush with the letterforms. Unconditional, so
          the row is the same row whether or not anyone here owns a glow. */}
      <span className="party-lobby__player-name wg-glow-room">
        {/* Dark card → the dark glow variant. The halo idiom below the name is
            the SAME one the "(elo)" suffix uses. */}
        {/* Only the username shrinks: it ellipsises in its own box so the flag
            and rating stay whole and nothing overflows into the glow relief. */}
        <span className="wg-name-clip">
          <UsernameWithFlag username={p.username} isGuest={process.env.NEXT_PUBLIC_COOLMATH}
            nameGlow={p.nameGlow} />
        </span>
        {p.countryCode && <CountryFlag countryCode={p.countryCode} marginRight="0" />}
        {/* League-colored "(elo)" like the duel HP bars; guests carry no elo
            (and the pending-shell placeholder row has none) so it just skips. */}
        {typeof p.elo === 'number' && (
          <span className="party-lobby__elo" style={{
            color: getLeague(p.elo)?.light ?? getLeague(p.elo)?.color ?? '#60a5fa',
            textShadow: `0 0 10px ${getLeague(p.elo)?.light ?? getLeague(p.elo)?.color ?? '#60a5fa'}60`
          }}>
            ({p.elo})
          </span>
        )}
      </span>
      <span className="party-lobby__player-tags">
        {p.id === myId && <span className="party-lobby__you">{text("you")}</span>}
        {p.host && <FaCrown className="party-lobby__crown" title={text("host")} />}
        {teamGame && isUnassigned && canMove(p) && (
          <>
            <button className="party-lobby__move" title={text("moveToTeam", { team: text("team1") })}
              onClick={() => handleAction("setPlayerTeam", p.id, 'a')}><FaChevronLeft /></button>
            <button className="party-lobby__move" title={text("moveToTeam", { team: text("team2") })}
              onClick={() => handleAction("setPlayerTeam", p.id, 'b')}><FaChevronRight /></button>
          </>
        )}
        {teamGame && !isUnassigned && (p.team === 'a' || p.team === 'b') && canMove(p) && (
          <button
            className="party-lobby__move"
            aria-label={p.id === myId ? text("switchTeam") : text("moveToTeam", { team: text(p.team === 'a' ? 'team2' : 'team1') })}
            title={p.id === myId ? text("switchTeam") : text("moveToTeam", { team: text(p.team === 'a' ? 'team2' : 'team1') })}
            onClick={() => handleAction("setPlayerTeam", p.id, p.team === 'a' ? 'b' : 'a')}
          >{p.team === 'a' ? <FaChevronRight /> : <FaChevronLeft />}</button>
        )}
        {host && !pending && !is2v2 && p.id !== myId && (
          <>
          <button
            className="party-lobby__kick party-lobby__makehost"
            aria-label={text("makeHost")}
            title={text("makeHost")}
            onClick={() => {
              setTransferTarget({ id: p.id, username: p.username });
              setTransferModalOpen(true);
            }}
          ><FaCrown /></button>
          <button
            className="party-lobby__kick"
            aria-label={text("kickPlayer")}
            title={text("kickPlayer")}
            onClick={() => {
              setKickTarget({ id: p.id, username: p.username });
              setKickModalOpen(true);
            }}
          ><FaXmark /></button>
          </>
        )}
      </span>
    </div>
  );

  const copyLink = async () => {
    const ok = await copyPartyLink(gameData.code, inCrazyGames);
    if (ok) toast.success(text(SHARES_CODE_ONLY ? "inviteCodeCopied" : "inviteLinkCopied"));
    else toast.error(text("shareFailed"));
  };

  // timePerRound arrives in ms; the "timer disabled" sentinel is 24h.
  const timerLabel = gameData?.timePerRound >= 24 * 60 * 60 * 1000
    ? text("timerOff")
    : text("secondsShort", { secs: Math.round((gameData?.timePerRound ?? 0) / 1000) });
  const movement = gameData?.nm && gameData?.npz ? "NMPZ"
    : gameData?.nm ? "NM"
    : gameData?.npz ? "NPZ" : "";

  const heading = quiz ? text(MODE_LABEL_KEYS[quiz.id]) : gameData?.displayLocation || text('allCountries');
  const length = pending ? '' : quiz
    ? partyQuizLabels(text, quiz.id, gameData.region).summary(quiz.race ? gameData.raceCount : gameData.rounds)
    : text('roundsCount', { rounds: gameData.rounds });

  const canEdit = host && !pending && !multiplayerState.partySaving && multiplayerState.connected;
  const titleField = quiz ? 'game' : 'map';
  const shortcut = (field, content, tile = false) => canEdit && !(field === 'rounds' && quiz?.pool === 'board') ? (
    <button type="button" className={styles.shortcut} onClick={() => onEditOptions(field)}
      aria-label={tile ? heading : undefined} tabIndex={tile ? -1 : undefined}>
      {content}
    </button>
  ) : content;

  // One source for the countdown label — it renders in two places (non-host
  // status line, host Find Match button) and must never drift between them.
  const queueingLabel = queueCountdown != null ? `${text("queueingIn", { s: queueCountdown })}…` : null;

  // At most ONE status line, picked by priority.
  let status = null;
  if (queueingLabel && !host) status = queueingLabel;
  else if (!host) status = `${text("waitingForHostToStart")}...`;
  else if (is2v2 && !partyFull) status = text("twovtwoSoloHint");
  else if (!is2v2 && gameData?.partyMapUnavailable) status = text('mapNotFound');
  else if (quiz && gameData.partyQuizBlocked) status = text('quizNeedsUpdate');
  else if (!is2v2 && !pending && !enoughPlayers) status = text("singlePlayerNeeded");
  else if (teamBlocked) status = text("teamNeedsPlayers");
  else if (!is2v2 && !pending && generatingBlocked) status = `${text("generating")}...`;

  // No .join-party-container wrapper here: multiplayerHome owns ONE
  // persistent dim container for the join card and this lobby, so swapping
  // cards can't remount the veil (dimFadeIn from opacity 0 = background flash).
  return (
    <>
      {/* Parties get a wider card (roster + team columns need room); the 2v2
          staging lobby keeps the original compact footprint. */}
      <div className={`join-party-card party-lobby ${is2v2 ? 'party-lobby--ranked' : 'party-lobby--party'}${leaving ? ' party-lobby--leaving' : ''}`} inert={leaving}>
        <div className="party-lobby__header">
          <div className={styles.titleRow}>
            <h2 className="party-lobby__title">
              {is2v2 ? text("twovtwo") : (host ? text("yourPrivateGame") : text("privateGame"))}
            </h2>
            {/* By the title, not in the code row (owner ruling): the code row
                keeps only the ways to share the code. */}
            {!is2v2 && signedIn && (
              <button
                className={`party-lobby__icon-btn ${styles.titleBtn}`}
                aria-label={text("inviteFriends")}
                title={inviteBlocked || text("inviteFriends")}
                aria-haspopup="dialog"
                disabled={!canInvite}
                onClick={() => setInviteCode(gameData.code)}
              ><FaUserPlus /></button>
            )}
          </div>
        </div>

        {is2v2 && (
          <div className="ranked-duo" aria-label={text("yourTeam")} role="group" aria-live="polite">
            {players.map(p => renderPlayerRow(p))}
            {!partyFull && (teammateSearch ? (
              <div className="party-lobby__player ranked-duo__seat">
                <NextImage.default alt="" src={asset('/loader.webp')} width={24} height={24} />
                {text("findingTeammate")}…
              </div>
            ) : (
              <button className="party-lobby__player ranked-duo__seat g2_green_button3" disabled={signedIn ? !canInvite : pending}
                aria-haspopup={signedIn ? "dialog" : undefined}
                onClick={() => signedIn ? setInviteCode(gameData.code) : handleAction("joinPrivateGame")}>
                <FaPlus /> {text(signedIn ? "inviteFriend" : "twovtwoHaveCode")}
              </button>
            ))}
          </div>
        )}

        <div className="party-lobby__code-block">
          <div className="party-lobby__code-label-row">
            <span className="party-lobby__code-label">{text("gameCode")}</span>
            <button
              className="party-lobby__eye"
              aria-label={codeHidden ? text("showCode") : text("hideCode")}
              title={codeHidden ? text("showCode") : text("hideCode")}
              disabled={pending}
              onClick={() => setCodeHidden((v) => !v)}
            >{codeHidden ? <FaEyeSlash /> : <FaEye />}</button>
            {/* Lock rides the eye's small chrome, up here by the label (user
                ruling; mobile parity — its lock sits by the eye too). Sends
                only the locked field. */}
            {host && !is2v2 && (
              <button
                className={`party-lobby__eye party-lobby__lock-btn ${gameData?.locked ? 'locked' : ''}`}
                aria-label={text("lockParty")}
                title={text("lockParty")}
                disabled={pending}
                onClick={() => handleAction("setPartySecurity", { locked: !gameData?.locked })}
              >{gameData?.locked ? <FaLock /> : <FaLockOpen />}</button>
            )}
          </div>
          <div className="party-lobby__code-row">
            <span className="party-lobby__code">{pending || codeHidden ? "••••••" : gameData.code}</span>
            <button
              className="party-lobby__icon-btn"
              aria-label={text(SHARES_CODE_ONLY ? "copyCode" : "copyLink")}
              title={inviteBlocked || text(SHARES_CODE_ONLY ? "copyCode" : "copyLink")}
              disabled={!canShare}
              onClick={copyLink}
            ><FaLink /></button>
            {qrOffered && (
              <button
                className={`party-lobby__icon-btn ${styles.qrButton}`}
                aria-label={text("showQrCode")}
                title={inviteBlocked || text("showQrCode")}
                disabled={!qrLink}
                popoverTarget="party-qr"
              ><FaQrcode /></button>
            )}
          </div>
          {is2v2 && !partyFull && signedIn && !teammateSearch && (
            <button className="party-lobby__icon-btn ranked-duo__join" onClick={() => handleAction("joinPrivateGame")}>
              <FaArrowRightToBracket /> {text("twovtwoHaveCode")}
            </button>
          )}
        </div>

        {!is2v2 && (
          <div className={styles.gameSize}>
            <div ref={gameRow} className={styles.gameRow}>
              {shortcut(titleField, <PartyGameTile key={quiz?.id || gameData?.map} quiz={quiz} map={gameData?.map} region={gameData?.region} />, true)}
              <strong key={`heading-${heading}`} className={styles.gameHeading}>{shortcut(titleField, pending ? '…' : heading)}</strong>
              {host && (
                <button className="party-lobby__edit-btn" type="button"
                  disabled={!canEdit}
                  onClick={() => onEditOptions()}
                ><FaPen /> {text("editOptions")}</button>
              )}
              {!pending && (
                <div className={styles.gameSummary}
                  key={[quiz?.id, gameData.region, movement, length, timerLabel, teamGame].join('|')}>
                  {quiz?.supportsRegion && shortcut('region', <span>
                    <FaEarthAmericas aria-hidden="true" />
                    {regionLabel(quiz.id, gameData.region, { t: text, countryName: c => nameFromCode(c, lang) })}
                  </span>)}
                  {!quiz && movement && shortcut('movement', <span>{movement}</span>)}
                  {shortcut('rounds', <span>{quiz?.race ? <FaLocationCrosshairs aria-hidden="true" /> : <FaLayerGroup aria-hidden="true" />}{length}</span>)}
                  {!quiz?.race && shortcut('timer', <span><FaStopwatch aria-hidden="true" />{timerLabel}</span>)}
                  {teamGame && shortcut('format', <span>{text("teamDuel")}</span>)}
                </div>
              )}
            </div>
          </div>
        )}

        {!is2v2 && <div className={`party-lobby__section${players.length > 4 ? ' party-lobby__section--large' : ''}`}>
          <div className="party-lobby__section-head">
            <span className="party-lobby__section-label">{teamGame ? text("teams") : text("players")}</span>
            {teamGame && host && (
              <button
                className="party-lobby__edit-btn"
                disabled={players.length < 2}
                onClick={() => handleAction("shuffleTeams")}
              ><FaShuffle /> {text("shuffleTeams")}</button>
            )}
            <span className="party-lobby__count">
              {/* Always show the cap when the server sent one ("3/200") so
                  the party limit is visible. Empty-seat placeholders still
                  only render for small caps (emptySeats above). */}
              {teamGame
                ? `${teamA.length}v${teamB.length}`
                : `${players.length}${Number.isFinite(seatCount) ? `/${seatCount}` : ''}`}
            </span>
          </div>

          {teamGame ? (
            <>
              <div className="party-lobby__teams">
                {[['a', teamA], ['b', teamB]].map(([teamKey, teamPlayers]) => (
                  <div
                    key={teamKey}
                    className={`party-lobby__team ${players.find((p) => p.id === myId)?.team === teamKey ? 'party-lobby__team--mine' : ''}`}
                  >
                    <div className="party-lobby__team-head">
                      <span className="party-lobby__team-name">{text(teamKey === 'a' ? 'team1' : 'team2')}</span>
                      <span className="party-lobby__team-count">{teamPlayers.length}</span>
                    </div>
                    {teamPlayers.map((p) => renderPlayerRow(p, { compact: true }))}


                    {teamPlayers.length === 0 && (
                      <div className="party-lobby__team-empty">
                        {host ? text("teamNeedsPlayer") : text("noPlayersYet")}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {unassigned.length > 0 && (
                <div className="party-lobby__team party-lobby__team--unassigned">
                  {unassigned.map((p) => renderPlayerRow(p, { compact: true, unassigned: true }))}
                </div>
              )}
              {!host && gameData?.allowTeamPick && (
                <p className="party-lobby__hint party-lobby__hint--action">{text("youCanSwitchTeams")}</p>
              )}
            </>
          ) : (
            <div className="party-lobby__roster">
              {players.map((p) => renderPlayerRow(p))}
              {Array.from({ length: emptySeats }).map((_, i) => (
                <div key={`empty-${i}`} className="party-lobby__player party-lobby__player--empty">
                  {text("waitingForTeammate")}...
                </div>
              ))}
            </div>
          )}
        </div>}

        <div className="party-lobby__footer">
          {host && is2v2 && !teammateSearch && (
            <button
              className="gameBtn g2_green_button g2_button_style party-lobby__action"
              disabled={pending || queueCountdown != null}
              onClick={() => handleAction("find2v2Match")}
            ><FaBolt /> {queueingLabel ?? text("findMatch")}</button>
          )}
          {is2v2 && teammateSearch && (
            <button
              className="gameBtn g2_green_button3 g2_button_style party-lobby__action"
              onClick={() => handleAction("cancelTeammateSearch")}
            >{text("cancel")}</button>
          )}
          {host && !is2v2 && enoughPlayers && !generatingBlocked && !(quiz && gameData.partyQuizBlocked) && !teamBlocked && (
            <button
              className="gameBtn g2_green_button g2_button_style party-lobby__action"
              disabled={multiplayerState.partySaving || !multiplayerState.connected}
              onClick={() => handleAction("startGameHost")}
            ><FaPlay /> {text("startGame")}</button>
          )}
          {status && <p className="party-lobby__status" style={teammateSearch ? { visibility: 'hidden' } : undefined}>{status}</p>}
        </div>
      </div>

      {qrLink && (
        <div
          id="party-qr"
          popover="auto"
          className={styles.qrPanel}
          onPointerDown={e => {
            if (!e.isPrimary || e.button !== 0 || e.target.closest('button')) return;
            const panel = e.currentTarget;
            const rect = panel.getBoundingClientRect();
            qrDrag.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
            panel.setPointerCapture(e.pointerId);
          }}
          onPointerMove={e => {
            const panel = e.currentTarget;
            if (!e.isPrimary || !qrDrag.current || !panel.hasPointerCapture(e.pointerId)) return;
            panel.dataset.moved = '';
            panel.style.setProperty('--qr-x', `${e.clientX - qrDrag.current.x}px`);
            panel.style.setProperty('--qr-y', `${e.clientY - qrDrag.current.y}px`);
          }}
          onLostPointerCapture={() => { qrDrag.current = null; }}
        >
          <div className={styles.qrHeader}>
            {text("scanToJoin")}
            <button popoverTarget="party-qr" popoverTargetAction="hide" aria-label={text("close")}>
              <FaXmark />
            </button>
          </div>
          <QrCode value={qrLink} label={text("scanToJoin")} className={styles.qrLarge} />
        </div>
      )}

      {canInvite && (
        <InviteFriendsModal key={gameData.code} open={inviteOpen} onClose={() => setInviteCode(null)}
          code={gameData.code} players={players} inCrazyGames={inCrazyGames} copyLink={copyLink} />
      )}

      <Modal
        isOpen={kickModalOpen}
        onClose={() => setKickModalOpen(false)}
        title={text("kickPlayer")}
        actions={
          <>
            <button onClick={() => setKickModalOpen(false)}>{text("cancel")}</button>
            <button onClick={() => {
              handleAction("kickPlayer", kickTarget?.id);
              setKickModalOpen(false);
            }}>{text("kickPlayer")}</button>
          </>
        }
      >
        <p style={{ margin: 0 }}>{text("kickConfirm", { name: kickTarget?.username ?? "" })}</p>
      </Modal>

      <Modal
        isOpen={transferModalOpen}
        onClose={() => setTransferModalOpen(false)}
        title={text("makeHost")}
        actions={
          <>
            <button onClick={() => setTransferModalOpen(false)}>{text("cancel")}</button>
            <button onClick={() => {
              handleAction("transferHost", transferTarget?.id);
              setTransferModalOpen(false);
            }}>{text("makeHost")}</button>
          </>
        }
      >
        <p style={{ margin: 0 }}>{text("makeHostConfirm", { name: transferTarget?.username ?? "" })}</p>
      </Modal>
    </>
  );
}
