import { Fragment, useCallback, useState, useEffect, useLayoutEffect, useRef } from "react";
import { FaMinus, FaPlus, FaChevronDown, FaCheck } from "react-icons/fa";
import { IoInformationCircleOutline } from "react-icons/io5";
import { SmallNationsDialog } from "./quiz/SmallNationsInfo";
import { FaUserGroup } from "react-icons/fa6";
import { useTranslation } from "./useTranslations";
import Modal from "react-responsive-modal";
import MapsModal from "./maps/mapsModal";
import PartyGameTile from "./partyGameTile";
import styles from "@/styles/partyModal.module.css";
import { NO_TIMER_SECONDS, QUIZ_PARTIES } from "../shared/modes/catalog.js";
import { quizCountry } from "./quiz/quizCountry";
import { defaultRegion, HUB_ORDER, quizKey, quizOf, MODE_LABEL_KEYS, regionLabel, regionsOf, islandOption } from "../shared/modes/client.js";
import { partyQuizLabels, partyQuizOf, resolveQuizOptions } from "../shared/modes/party.js";
import nameFromCode from "./utils/nameFromCode";
import { useMultiplayer } from "./multiplayer/MultiplayerProvider";

function AnimatedOptions({ open, children }) {
    return (
        <div className={styles.resize} inert={!open}>
            <div>{children}</div>
        </div>
    );
}

function Segments({ focusRef, label, hint, choices, value, onChange }) {
    const index = choices.findIndex(([id]) => id === value);
    return (
        <div className={styles.field}>
            <span>{label}</span>
            <div className={styles.segments} role="group" aria-label={label}
                style={{ "--count": choices.length, "--index": index }}>
                {choices.map(([id, name, title]) => (
                    <button ref={id === value ? focusRef : undefined} key={id} title={title} aria-pressed={id === value} onClick={() => {
                        if (id !== value) onChange(id);
                    }}>{name}</button>
                ))}
            </div>
            {hint && <p className={styles.hint}>{hint}</p>}
        </div>
    );
}

function Checkbox({ label, value, onChange, compact }) {
    return (
        <label className={compact ? `${styles.checkbox} ${styles.compact}` : styles.checkbox}>
            <input type="checkbox" checked={value} onChange={e => onChange(e.target.checked)} />
            {label}
        </label>
    );
}

function Toggle({ focusRef, label, value, onChange }) {
    return (
        <button ref={focusRef} className={styles.row} role="switch" aria-checked={value} onClick={() => onChange(!value)}>
            {label}<span className={styles.toggle} />
        </button>
    );
}

function Stepper({ focusRef, label, value, onChange, commit, adjust, min, max, unit, hidden }) {
    return (
        <div className={styles.stepper} inert={hidden}>
            <button disabled={min} aria-label={`− ${label}`} onClick={() => adjust(-1)}><FaMinus /></button>
            <label>
                <input ref={focusRef} onFocus={focusRef ? e => e.target.select() : undefined} type="text" inputMode="numeric" aria-label={label} value={value}
                    style={{ width: Math.max(1, value.length) + "ch" }}
                    onChange={e => onChange(e.target.value.replace(/\D/g, ""))}
                    onBlur={e => commit(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') e.target.blur(); }} />
                {unit}
            </label>
            <button disabled={max} aria-label={`+ ${label}`} onClick={() => adjust(1)}><FaPlus /></button>
        </div>
    );
}

export default function PartyModal({ editField, onClose, ws, setWs, multiplayerError, multiplayerState, setMultiplayerState, session, handleAction, gameOptions, setGameOptions, shown, setSelectCountryModalShown, selectCountryModalShown }) {
    const { t: text, lang } = useTranslation("common");
    const { partyQuizVersion } = useMultiplayer();
    const enabled = QUIZ_PARTIES && partyQuizVersion >= 2;
    const room = multiplayerState?.gameData;
    const guestHost = room?.hostGuest ?? !session?.token?.username;
    const initialFocus = useRef(null);
    const focusFor = field => (editField || 'map') === field ? initialFocus : undefined;
    const [mapsClosing, setMapsClosing] = useState(false);
    const finishMaps = useCallback(() => {
        setSelectCountryModalShown(false);
        setMapsClosing(false);
    }, [setSelectCountryModalShown]);
    const [gameOpen, setGameOpen] = useState(false);
    const smallNationsRef = useRef(null);
    const gameButton = useRef(null);
    const settings = useRef(null);
    const pickerStart = useRef(null);
    const toggleGames = () => {
        const button = gameButton.current;
        const card = button.parentElement;
        pickerStart.current = [button, card, settings.current, card.parentElement]
            .map(element => [element, element.getBoundingClientRect().height]);
        setGameOpen(!gameOpen);
    };

    useLayoutEffect(() => {
        if (!pickerStart.current) return;
        // Measure the scroll area after flex has capped it to the viewport.
        // Otherwise the dialog hits its limit halfway through the list animation.
        const heights = pickerStart.current.map(([element, from]) => [element, from, element.offsetHeight]);
        pickerStart.current = null;
        const animations = heights
            .filter(([, from, to]) => Math.abs(from - to) > 0.5)
            .map(([element, from, to]) => element.animate(
                { height: [from + 'px', to + 'px'] },
                { duration: 360, easing: 'cubic-bezier(.35, 0, .3, 1)' }
            ));
        return () => animations.forEach(animation => animation.cancel());
    }, [gameOpen]);

    const [revision, setRevision] = useState();
    const [classicMap, setClassicMap] = useState({});
    const [preferences, setPreferences] = useState({});

    // Local state for number inputs to allow free typing
    const [localRounds, setLocalRounds] = useState(multiplayerState?.createOptions?.rounds?.toString() || "5");
    const [localTime, setLocalTime] = useState(multiplayerState?.createOptions?.timePerRound?.toString() || "30");

    const [timerOff, setTimerOff] = useState(false);
    const [localTeamGame, setLocalTeamGame] = useState(false);
    const [localScoring, setLocalScoring] = useState('closest');
    const [localAllowPick, setLocalAllowPick] = useState(false);
    // Party comms are EXCLUSIVE by user ruling: chat / emotes / off, host
    // picks, chat is the default. Maps onto the two server booleans
    // (disableEmotes/disableChat) so old clients and the server contract
    // stay untouched: chat = emotes off, emotes = chat off, off = both off.
    const [localComms, setLocalComms] = useState('chat');
    // Lock stays on the code row. Guest access is part of the draft.
    const [localAllowGuests, setLocalAllowGuests] = useState(true);
    // Game (Street View or a quiz) and quiz region, buffered like team
    // config and sent with setPrivateGameOptions on Save.
    const [localMode, setLocalMode] = useState('classic');
    // Keep the user's edits local across a trip to Maps.
    useEffect(() => {
        if (!shown) return;
        const classic = room?.mode && room.mode !== 'classic' ? room.partyPreferences?.classic : room;
        const mode = enabled ? room?.mode ?? 'classic' : 'classic';
        setGameOpen(editField === 'game');
        setRevision(room?.configRevision);
        setPreferences({ ...room?.partyPreferences, classic: { seconds: classic?.timePerRound / 1000 || 30 } });
        setLocalMode(mode);
        setLocalRounds(String(classic?.rounds ?? 5));
        loadTimer(room?.timePerRound / 1000 || 30);
        setClassicMap({
            location: classic?.location ?? classic?.map ?? 'all',
            displayLocation: classic?.displayLocation ?? text("allCountries"),
        });
        setGameOptions(prev => ({
            ...prev, nm: !!classic?.nm, npz: !!classic?.npz, showRoadName: classic?.showRoadName ?? true,
        }));
        setLocalTeamGame(!!(room?.classicTeam?.enabled ?? room?.teamGame));
        setLocalScoring(room?.classicTeam?.scoring ?? room?.teamScoring ?? 'closest');
        setLocalAllowPick(!!(room?.classicTeam?.allowPick ?? room?.allowTeamPick));
        setLocalComms(room?.disableChat && room.disableEmotes ? 'none'
            : room?.disableChat || !session?.token?.username ? 'emotes' : 'chat');
        setLocalAllowGuests(room?.allowGuests !== false);
        // Lobby roster updates must never reset a draft.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [shown, room?.gameId, editField]);

    const countryCode = shown ? quizCountry(session) : null;
    const quiz = partyQuizOf(localMode);
    const board = quiz && resolveQuizOptions(preferences[localMode], { mode: localMode, region: preferences[localMode]?.region ?? defaultRegion(localMode, countryCode) });
    const active = board?.active;
    const showSmallNations = active && islandOption(localMode, active.region);
    const labels = active && partyQuizLabels(text, localMode, active.region);
    const count = active?.raceCount ?? active?.rounds;
    const patchBoard = patch => {
        const result = resolveQuizOptions(board.preference, { mode: localMode, ...patch });
        if (!result.error) setPreferences({ ...preferences, [localMode]: result.preference });
    };

    function loadTimer(seconds) {
        setTimerOff(seconds === NO_TIMER_SECONDS);
        setLocalTime(String(seconds === NO_TIMER_SECONDS ? 30 : seconds));
    }

    const isTimerDisabled = timerOff && !quiz?.timerRequired;
    const clampRounds = (value) => Math.max(1, Math.min(20, parseInt(value) || 5));
    const maxTime = quiz?.timerRequired ? 60 : 300;
    const clampTime = (value) => Math.max(10, Math.min(maxTime, parseInt(value) || 30));
    const commitRounds = value => setLocalRounds(String(clampRounds(value)));
    const commitTime = value => setLocalTime(String(clampTime(value)));

    const adjustRounds = (delta) => {
        const current = parseInt(localRounds) || 5;
        commitRounds(current + delta);
    };
    
    const seconds = isTimerDisabled ? NO_TIMER_SECONDS : clampTime(localTime);
    const closeGames = () => {
        toggleGames();
        gameButton.current?.focus();
    };
    const changeGame = (mode) => {
        closeGames();
        if (mode === localMode) return;
        // Store the timer with its board so switching games never overwrites another draft.
        if (!quiz?.race) setPreferences({ ...preferences, [localMode]: { ...board?.preference, seconds } });
        setLocalMode(mode);
        loadTimer(preferences[mode]?.seconds ?? quizOf(mode)?.defaultTimePerRound ?? 30);
    };
    const isValidRoundTime = quiz?.race || isTimerDisabled || (Number(localTime) >= 10 && Number(localTime) <= maxTime);
    const canSave = room?.host && isValidRoundTime && (!quiz || (active && !room.partyQuizBlocked));
    const commitAndClose = () => {
        if (!canSave) return;
        const finalOptions = {
            mode: localMode,
            configRevision: revision,
            ...(quiz ? {
                region: active.region, islands: active.islands, lengthChoice: active.lengthChoice,
                ...(!quiz.race && { timePerRound: seconds }),
            } : {
                ...classicMap,
                rounds: clampRounds(localRounds),
                timePerRound: seconds,
                nm: gameOptions.nm,
                npz: gameOptions.npz,
                showRoadName: gameOptions.showRoadName,
            }),
            // Guest hosts choose emotes or off (never chat: they can neither
            // send it nor moderate the room), so their chat flag is pinned true
            // and only the emote flag follows the choice.
            ...(session?.token?.username ? {
                disableEmotes: localComms === 'chat' || localComms === 'none',
                disableChat: localComms === 'emotes' || localComms === 'none',
            } : {
                disableEmotes: localComms === 'none',
                disableChat: true,
            }),
        };

        const changes = {};
        if (!quiz && (localTeamGame !== !!(room.classicTeam?.enabled ?? room.teamGame)
            || (localTeamGame && localScoring !== (room.classicTeam?.scoring ?? room.teamScoring ?? 'closest'))
            || (localTeamGame && localAllowPick !== !!(room.classicTeam?.allowPick ?? room.allowTeamPick)))) {
            changes.team = { enabled: localTeamGame, scoring: localScoring, allowTeamPick: localAllowPick };
        }
        if (!guestHost && localAllowGuests !== (room.allowGuests !== false)) changes.allowGuests = localAllowGuests;
        if (!handleAction("setPrivateGameOptions", finalOptions, changes)) return;
        onClose();
    };

    // The modal library keeps the Escape listener it registered on open.
    const escapeAction = useRef(null);
    escapeAction.current = selectCountryModalShown ? null : commitAndClose;

    const gameName = id => text(id === 'classic' ? 'quizStreetView' : MODE_LABEL_KEYS[id]);
    const mapName = classicMap.displayLocation || classicMap.location || text("allCountries");
    const movement = gameOptions.nm && gameOptions.npz ? 'nmpz' : gameOptions.nm ? 'noMove' : 'moving';
    const comms = session?.token?.username ? ['chat', 'emotes', 'none'] : ['emotes', 'none'];

    return (
        <>
        <Modal
            open={shown}
            focusTrapped={!selectCountryModalShown}
            initialFocusRef={editField === 'game' ? gameButton : initialFocus}
            onClose={() => { if (!smallNationsRef.current?.open) escapeAction.current?.(); }}
            closeOnOverlayClick={false}
            ariaLabelledby="party-options-title"
            showCloseIcon={false}
            blockScroll={false}
            animationDuration={shown ? 350 : 220}
            classNames={{
                root: styles.root, modal: `party-modal-container ${styles.sheet}`,
                modalContainer: selectCountryModalShown && !mapsClosing ? `${styles.stage} ${styles.covered}` : styles.stage,
                overlay: styles.backdrop, modalAnimationIn: styles.enter, modalAnimationOut: styles.exit,
            }}
        >
            <header className={styles.header}>
                <h2 id="party-options-title">{text("editOptions")}</h2>
                {enabled && <button aria-label={text('save')} disabled={!canSave} onClick={commitAndClose}><FaCheck /></button>}
            </header>
            <div className={styles.scroll} onKeyDown={event => {
                if (gameOpen && event.key === 'Escape') {
                    event.stopPropagation();
                    closeGames();
                }
            }}>
                {enabled && <>
                    <h3 className={styles.gameMode}>{text("gameMode")}</h3>
                    <div className={styles.games}>
                        <button ref={gameButton} className={styles.current} aria-expanded={gameOpen}
                            aria-label={`${text('quizGame')}, ${gameName(localMode)}`} aria-describedby="party-game-hint" onClick={toggleGames}>
                            <span className={styles.selection}>
                                <PartyGameTile quiz={quiz} region={active?.region} />
                                <span className={styles.choice}>
                                    {gameName(localMode)}
                                    <span id="party-game-hint">{text(quizKey(localMode, "PartyDescription"))}</span>
                                </span>
                            </span>
                            <span className={styles.original}>{text('classicMode')}</span>
                            <FaChevronDown className={styles.gameArrow} />
                        </button>
                        <div className={styles.disclosure} inert={!gameOpen}>
                            <div className={styles.gameList}>
                                {['classic', ...HUB_ORDER].map((id, index) => (
                                    <Fragment key={id}>
                                        {index === 1 && (
                                            <div className={styles.quizTitle}>
                                                {text('quizModes')} <span>{text('partyQuizNew')}</span>
                                            </div>
                                        )}
                                        <button aria-pressed={id === localMode} disabled={id !== 'classic' && room?.partyQuizBlocked}
                                            onClick={() => changeGame(id)}>
                                            <PartyGameTile quiz={quizOf(id)} region={preferences[id]?.region ?? defaultRegion(id, countryCode)} />
                                            {gameName(id)}
                                            <span className={styles.check} aria-hidden="true">{id === localMode && <FaCheck />}</span>
                                        </button>
                                    </Fragment>
                                ))}
                            </div>
                        </div>
                    </div>
                </>}
                <div ref={settings} className={styles.settings}>
                    {enabled && room?.partyQuizBlocked && (
                        <p className={styles.notice}>{text('quizNeedsUpdate')}</p>
                    )}
                    {!quiz && (
                        <button ref={focusFor('map')} className={styles.map} onClick={() => setSelectCountryModalShown(true)}>
                            <span className={styles.choice}>
                                <small>{text("map")}</small>
                                <strong>{mapName}</strong>
                            </span>
                            <span className={styles.change}>{text("change")}</span>
                        </button>
                    )}
                    {active && quiz.supportsRegion && (
                        <label className={styles.row}>
                            {text(quiz.regions ? 'country' : 'quizRegion')}
                            <span className={styles.region}>
                                <select ref={focusFor('region')} value={active.region} onChange={e => patchBoard({ region: e.target.value })}>
                                    {regionsOf(localMode, countryCode).map(r => (
                                        <option key={r} value={r}>
                                            {regionLabel(localMode, r, { t: text, countryName: c => nameFromCode(c, lang) })}
                                        </option>
                                    ))}
                                </select>
                                <FaChevronDown />
                            </span>
                        </label>
                    )}
                    {active && quiz.pool !== 'board' && <Fragment key={localMode}>
                        <Segments focusRef={focusFor('rounds')} label={labels.label} value={count}
                            choices={board.lengths.map(({ count }) => [count, labels.option(count, board.eligible)])}
                            onChange={n => patchBoard({ lengthChoice: board.lengths.find(l => l.count === n).choice })} />
                        <AnimatedOptions open={showSmallNations}>
                            <div className={styles.islands}>
                                <Checkbox compact label={text('quizIslands')} value={active.islands} onChange={islands => patchBoard({ islands })} />
                                {showSmallNations && <button type="button" aria-haspopup="dialog" aria-label={text('quizSmallNationsTitle')}
                                    onClick={() => smallNationsRef.current.showModal()}>
                                    <IoInformationCircleOutline aria-hidden="true" />
                                </button>}
                            </div>
                        </AnimatedOptions>
                    </Fragment>}

                    {!quiz && <>
                        <Segments focusRef={focusFor('format')} label={text(enabled ? "partyFormat" : "gameMode")} value={localTeamGame}
                            hint={text(localTeamGame ? "teamDuelModeHint" : "classicModeHint")}
                            choices={[[false, text("classicMode")], [true, <><FaUserGroup /> {text("teamDuel")}</>]]}
                            onChange={team => {
                                setLocalTeamGame(team);
                                if (!isTimerDisabled && Number(localTime) === (team ? 30 : 60)) setLocalTime(team ? '60' : '30');
                            }} />
                        <AnimatedOptions open={localTeamGame}>
                            <Segments label={text("scoring")} value={localScoring} onChange={setLocalScoring}
                                hint={text(localScoring === 'average' ? 'scoringAverageHint' : 'scoringClosestHint')}
                                choices={[['closest', text('scoringClosest')], ['average', text('scoringAverage')]]} />
                            <Checkbox label={text("allowTeamPick")} value={localAllowPick} onChange={setLocalAllowPick} />
                        </AnimatedOptions>
                    </>}
                    {!quiz && (
                        <div className={styles.row}>
                            {text('rounds')}
                            <Stepper focusRef={focusFor('rounds')} label={text('rounds')} value={localRounds} onChange={setLocalRounds}
                                commit={commitRounds} adjust={adjustRounds} min={Number(localRounds) <= 1} max={Number(localRounds) >= 20} />
                        </div>
                    )}
                    {!quiz?.race && (
                        <div className={styles.row}>
                            {quiz?.timerRequired ? text('timer') : (
                                <Toggle focusRef={isTimerDisabled ? focusFor('timer') : undefined} label={text('timer')}
                                    value={!isTimerDisabled} onChange={on => setTimerOff(!on)} />
                            )}
                            <Stepper hidden={isTimerDisabled} focusRef={!isTimerDisabled ? focusFor('timer') : undefined}
                                label={text('timer')} value={localTime} onChange={setLocalTime} commit={commitTime}
                                adjust={delta => commitTime((parseInt(localTime) || 30) + delta * 10)}
                                unit={text('secondsShort', { secs: '' })} min={Number(localTime) <= 10} max={Number(localTime) >= maxTime} />
                        </div>
                    )}
                    {!quiz && (
                        <label className={styles.row}>
                            {text('partyMovement')}
                            <span className={styles.region}>
                                <select ref={focusFor('movement')} value={movement} title={movement === 'nmpz' ? text('nmpz') : undefined}
                                    onChange={({ target: { value } }) => setGameOptions({ ...gameOptions, nm: value !== 'moving', npz: value === 'nmpz' })}>
                                    <option value="moving">{text('moving')}</option>
                                    <option value="noMove">{text('noMove')}</option>
                                    <option value="nmpz" title={text('nmpz')}>NMPZ</option>
                                </select>
                                <FaChevronDown />
                            </span>
                        </label>
                    )}
                </div>

                <div className={styles.access}>
                    <Segments label={text('communication')} value={localComms} onChange={setLocalComms}
                        choices={comms.map(id => [id, text(id === 'none' ? 'commsOff' : id)])} />
                    {!guestHost && <Toggle label={text('allowGuests')} value={localAllowGuests} onChange={setLocalAllowGuests} />}
                </div>
            </div>
            <footer className={styles.footer}>
                <button disabled={!canSave}
                    onClick={commitAndClose}>{text("save")}</button>
            </footer>
            {showSmallNations && <SmallNationsDialog dialogRef={smallNationsRef} />}
        </Modal>
        <MapsModal
            showAllCountriesOption={true}
            hideCountryGuessrModes={true}
            partyPicker
            shown={shown && selectCountryModalShown}
            mapModalClosing={mapsClosing}
            onExitComplete={finishMaps}
            onClose={() => setMapsClosing(true)}
            session={session}
            text={text}
            customChooseMapCallback={(map) => {
                if (mapsClosing) return;
                setClassicMap({ location: map.countryMap || map.slug, displayLocation: map.name });
                setMapsClosing(true);
            }}
            chosenMap={classicMap.location}
            showOptions={false}
            gameOptions={gameOptions}
            setGameOptions={setGameOptions}
        />
        </>
    );
}
