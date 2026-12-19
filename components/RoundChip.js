import Countdown, { DIGIT_SLOT } from "./roundTimer";
import AnimatedCounter from "./AnimatedCounter";

// The round chip: the round on top, then the clock and the points. The
// Street View game (in its .timer spot) and every quiz round (the kit's
// renderChip) draw this one component, styled by styles/roundChip.css.
//   clock      shows the countdown slot; deadline null pauses it
//   points     omitted for chips without a score (multiplayer)
//   scoreWidth the widest row the chip can show, held invisibly so the chip
//              keeps one width and the visible row stays centred
export default function RoundChip({
  label,
  clock = false,
  deadline = null,
  timeOffset = 0,
  points,
  pointsLabel,
  scoreWidth,
  critical = false,
  className = "",
  children,
}) {
  const scored = points !== undefined && points !== null;
  return (
    <span className={`round-chip${critical ? " critical" : ""}${className ? ` ${className}` : ""}`}>
      <span className="timer__round-label">{label}</span>
      <span className="timer__main-row">
        {scoreWidth && <span className="timer__score-width" aria-hidden="true">{scoreWidth}</span>}
        {clock && (
          <>
            <span className="timer__countdown">
              {/* deadline=null pauses the rAF loop (components/roundTimer.js) */}
              <Countdown deadline={deadline} timeOffset={timeOffset} template={`${DIGIT_SLOT}s`} />
            </span>
            {scored && " · "}
          </>
        )}
        {scored && <><AnimatedCounter value={points} showIncrement={false} /> {pointsLabel}</>}
      </span>
      {children}
    </span>
  );
}
