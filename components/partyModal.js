import { Fragment, useCallback, useState, useEffect, useLayoutEffect, useRef } from "react";
import { FaMinus, FaPlus, FaChevronRight, FaChevronDown, FaCheck } from "react-icons/fa";
import { FaXmark } from "react-icons/fa6";
import { useTranslation } from "./useTranslations";
import Modal from "react-responsive-modal";
import MapsModal from "./maps/mapsModal";
import CountryFlag from "./utils/countryFlag";
import { partyMapCountry } from "../shared/game/partyMapImage";
import PartyGameTile from "./partyGameTile";
import styles from "@/styles/partyModal.module.css";
import { NO_TIMER_SECONDS, QUIZ_PARTIES } from "../shared/modes/catalog.js";
import { HUB_ORDER, quizOf, MODE_LABEL_KEYS, regionLabel, regionsOf, islandOption } from "../shared/modes/client.js";
import { resolveQuizOptions } from "../shared/modes/party.js";
import nameFromCode from "./utils/nameFromCode";
import { useMultiplayer } from "./multiplayer/MultiplayerProvider";

function AnimatedOptions({ open, children }) {
    return (
        <div className={styles.resize} inert={!open}>
            <div>{children}</div>
        </div>
    );
}

function Segments({ label, choices, value, onChange }) {
    const index = choices.findIndex(([id]) => id === value);
    return (
        <div className={styles.row}>
            <span>{label}</span>
            <div className={styles.segments} role="group" aria-label={label}
                style={{ "--count": choices.length, "--index": index }}>
                {choices.map(([id, name, title]) => (
                    <button key={id} title={title} aria-pressed={id === value} onClick={() => onChange(id)}>{name}</button>
                ))}
            </div>
        </div>
    );
}

function Toggle({ label, value, onChange }) {
    return (
        <button className={styles.row} role="switch" aria-checked={value} onClick={() => onChange(!value)}>
            {label}<span className={styles.toggle} />
        </button>
    );
}

function Stepper({ label, value, onChange, commit, adjust, min, max, off, unit }) {
    return (
        <div className={styles.row}>
            <span>{label}</span>
            <div className={styles.stepper}>
                <button disabled={min} aria-label={`− ${label}`} onClick={() => adjust(-1)}><FaMinus /></button>
                {off ? <output>{off}</output> : (
                    <label>
                        <input type="text" inputMode="numeric" aria-label={label} value={value}
                            style={{ width: Math.max(1, value.length) + "ch" }}
                            onChange={e => onChange(e.target.value.replace(/\D/g, ""))}
                            onBlur={e => commit(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter') e.target.blur(); }} />
                        {unit}
                    </label>
                )}
                <button disabled={max} aria-label={`+ ${label}`} onClick={() => adjust(1)}><FaPlus /></button>
            </div>
        </div>
    );
}

export default function PartyModal({ onClose, ws, setWs, multiplayerError, multiplayerState, setMultiplayerState, session, handleAction, gameOptions, setGameOptions, shown, setSelectCountryModalShown, selectCountryModalShown }) {
    const { t: text, lang } = useTranslation("common");
    const { partyQuizVersion } = useMultiplayer();
    const enabled = QUIZ_PARTIES && partyQuizVersion >= 2;
    const room = multiplayerState?.gameData;
    const mapButton = useRef(null);
    const [mapsClosing, setMapsClosing] = useState(false);
    const finishMaps = useCallback(() => {
        setSelectCountryModalShown(false);
        setMapsClosing(false);
    }, [setSelectCountryModalShown]);
    const [gameOpen, setGameOpen] = useState(false);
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
        setGameOpen(false);
        setRevision(room?.configRevision);
        setPreferences({ ...room?.partyPreferences, classic: { seconds: classic?.timePerRound / 1000 || 30 } });
        setLocalMode(mode);
        setLocalRounds(String(classic?.rounds ?? 5));
        setLocalTime(String(room?.timePerRound / 1000 || 30));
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
    }, [shown, room?.gameId]);

    const quiz = quizOf(localMode);
    const board = quiz && resolveQuizOptions(preferences[localMode], { mode: localMode });
    const active = board?.active;
    const count = active?.raceCount ?? active?.rounds;
    const lengthLabel = text(quiz?.race ? 'quizFindCount' : 'quizQuestions');
    const patchBoard = patch => {
        const result = resolveQuizOptions(board.preference, { mode: localMode, ...patch });
        if (!result.error) setPreferences({ ...preferences, [localMode]: result.preference });
    };

    const isTimerDisabled = Number(localTime) === NO_TIMER_SECONDS && !quiz?.timerRequired;
    const clampRounds = (value) => Math.max(1, Math.min(20, parseInt(value) || 5));
    const maxTime = quiz?.timerRequired ? 60 : 300;
    const clampTime = (value) => Math.max(10, Math.min(maxTime, parseInt(value) || 30));
    const commitRounds = value => setLocalRounds(String(clampRounds(value)));
    const commitTime = value => setLocalTime(String(clampTime(value)));

    const adjustRounds = (delta) => {
        const current = parseInt(localRounds) || 5;
        commitRounds(current + delta);
    };
    
    // One step below 10 seconds is "Off" (no timer); one step up from Off is 10.
    const adjustTime = (delta) => {
        if (isTimerDisabled) {
            if (delta > 0) commitTime(10);
            return;
        }
        const current = parseInt(localTime) || 30;
        if (delta < 0 && current <= 10 && !quiz?.timerRequired) {
            setLocalTime(String(NO_TIMER_SECONDS));
            return;
        }
        commitTime(current + delta);
    };

    const seconds = isTimerDisabled ? NO_TIMER_SECONDS : clampTime(localTime);
    const closeGames = () => {
        toggleGames();
        gameButton.current?.focus();
    };
    const changeGame = (mode) => {
        closeGames();
        if (mode === localMode) return;
        settings.current.animate({ opacity: [0, 1] }, { duration: 240, easing: 'ease-in-out' });
        // Store the timer with its board so switching games never overwrites another draft.
        if (!quiz?.race) setPreferences({ ...preferences, [localMode]: { ...board?.preference, seconds } });
        setLocalMode(mode);
        setLocalTime(String(preferences[mode]?.seconds ?? quizOf(mode)?.defaultTimePerRound ?? 30));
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
        if (localAllowGuests !== (room.allowGuests !== false)) changes.allowGuests = localAllowGuests;
        if (!handleAction("setPrivateGameOptions", finalOptions, changes)) return;
        onClose();
    };

    // The modal library keeps the Escape listener it registered on open.
    const escapeAction = useRef(null);
    escapeAction.current = selectCountryModalShown ? null : commitAndClose;

    const gameName = id => text(id === 'classic' ? 'quizStreetView' : MODE_LABEL_KEYS[id]);
    const mapCountry = partyMapCountry(classicMap.location);
    const movement = gameOptions.nm && gameOptions.npz ? 'nmpz' : gameOptions.nm ? 'noMove' : 'moving';
    const comms = session?.token?.username ? ['chat', 'emotes', 'none'] : ['emotes', 'none'];

    return (
        <>
        <Modal
            open={shown}
            focusTrapped={!selectCountryModalShown}
            initialFocusRef={mapButton}
            onClose={() => escapeAction.current?.()}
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
                {enabled && <button aria-label={text('save')} disabled={!canSave} onClick={commitAndClose}><FaXmark /></button>}
            </header>
            <div className={styles.scroll} onKeyDown={event => {
                if (gameOpen && event.key === 'Escape') {
                    event.stopPropagation();
                    closeGames();
                }
            }}>
                {enabled && (
                    <div className={styles.games}>
                        <button ref={gameButton} className={styles.current} aria-expanded={gameOpen}
                            aria-label={`${text('quizGame')}, ${gameName(localMode)}`} onClick={toggleGames}>
                            <span className={styles.selection}>
                                <PartyGameTile quiz={quiz} />
                                {gameName(localMode)}
                            </span>
                            <span className={styles.original}>{text('partyOriginalGame')}</span>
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
                                            <PartyGameTile quiz={quizOf(id)} />
                                            {gameName(id)}
                                            <span className={styles.check} aria-hidden="true">{id === localMode && <FaCheck />}</span>
                                        </button>
                                    </Fragment>
                                ))}
                            </div>
                        </div>
                    </div>
                )}
                <div ref={settings} className={styles.settings}>
                    {enabled && (room?.partyQuizBlocked || (quiz && room?.teamGame)) && (
                        <p className={styles.notice}>{text(room?.partyQuizBlocked ? 'quizNeedsUpdate' : 'quizTeamNotice')}</p>
                    )}
                    {!quiz && (
                        <button ref={mapButton} className={styles.row} onClick={() => setSelectCountryModalShown(true)}>
                            {text("map")}
                            <span className={styles.map}>
                                {mapCountry && <CountryFlag countryCode={mapCountry} marginRight="0" />}
                                {classicMap.displayLocation || classicMap.location || text("allCountries")}
                                <FaChevronRight />
                            </span>
                        </button>
                    )}
                    {active && quiz.supportsRegion && (
                        <label className={styles.row}>
                            {text(quiz.regions ? 'country' : 'quizRegion')}
                            <span className={styles.region}>
                                <select value={active.region} onChange={e => patchBoard({ region: e.target.value })}>
                                    {regionsOf(localMode).map(r => (
                                        <option key={r} value={r}>
                                            {regionLabel(localMode, r, { t: text, countryName: c => nameFromCode(c, lang) })}
                                        </option>
                                    ))}
                                </select>
                                <FaChevronDown />
                            </span>
                        </label>
                    )}
                    {active && <Fragment key={localMode}>
                        <AnimatedOptions open={islandOption(localMode, active.region)}>
                            <Toggle label={text('quizIslands')} value={active.islands} onChange={islands => patchBoard({ islands })} />
                        </AnimatedOptions>
                        <AnimatedOptions open={board.lengths.length > 1}>
                            <Segments label={lengthLabel} value={count}
                                choices={board.lengths.map(({ count, choice }) => [count, choice === 'all' ? text('quizAllCount', { count }) : count])}
                                onChange={n => patchBoard({ lengthChoice: board.lengths.find(l => l.count === n).choice })} />
                        </AnimatedOptions>
                    </Fragment>}

                    {!quiz && <>
                        <Segments label={text(enabled ? "partyFormat" : "gameMode")} value={localTeamGame}
                            choices={[[false, text("classicMode")], [true, text("teamDuel")]]}
                            onChange={team => {
                                setLocalTeamGame(team);
                                if (!isTimerDisabled && Number(localTime) === (team ? 30 : 60)) setLocalTime(team ? '60' : '30');
                            }} />
                        <AnimatedOptions open={localTeamGame}>
                            <Segments label={text("scoring")} value={localScoring} onChange={setLocalScoring}
                                choices={[['closest', text('scoringClosest')], ['average', text('scoringAverage')]]} />
                            <Toggle label={text("allowTeamPickShort")} value={localAllowPick} onChange={setLocalAllowPick} />
                        </AnimatedOptions>
                        <Stepper label={text('rounds')} value={localRounds} onChange={setLocalRounds}
                            commit={commitRounds} adjust={adjustRounds} min={Number(localRounds) <= 1} max={Number(localRounds) >= 20} />
                    </>}
                    {!quiz?.race && (
                        <Stepper label={text('timer')} value={localTime} onChange={setLocalTime}
                            commit={commitTime} adjust={delta => adjustTime(10 * delta)}
                            off={isTimerDisabled && text('commsOff')} unit={text('secondsShort', { secs: '' })}
                            min={isTimerDisabled || (quiz?.timerRequired && Number(localTime) <= 10)}
                            max={!isTimerDisabled && Number(localTime) >= maxTime} />
                    )}
                    {!quiz && (
                        <Segments label={text('partyMovement')} value={movement}
                            choices={[['moving', text('moving')], ['noMove', text('noMove')], ['nmpz', 'NMPZ', text('nmpz')]]}
                            onChange={v => setGameOptions({ ...gameOptions, nm: v !== 'moving', npz: v === 'nmpz' })} />
                    )}
                </div>

                <div className={styles.access}>
                    <Segments label={text('communication')} value={localComms} onChange={setLocalComms}
                        choices={comms.map(id => [id, text(id === 'none' ? 'commsOff' : id)])} />
                    <Toggle label={text('allowGuests')} value={localAllowGuests} onChange={setLocalAllowGuests} />
                </div>
            </div>
            <footer className={styles.footer}>
                <button disabled={!canSave}
                    onClick={commitAndClose}>{text("save")}</button>
            </footer>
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
