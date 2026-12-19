import RoundChip from '../RoundChip';

// The kit's renderChip for every quiz round, web and app: the Street View
// game's RoundChip. A stopped clock leaves the row, as when a game round
// ends, while the held score width keeps the chip still and centred.
// holdClock keeps the clock's width even while no clock shows.
export function quizRoundChip(t) {
  return function renderChip({ round, total, points, deadline = null, offset = 0, timed = false, critical = false, holdClock = false }) {
    return (
      <RoundChip
        label={t('round', { r: round, mr: total })}
        clock={timed && !!deadline}
        deadline={deadline}
        timeOffset={offset}
        points={points}
        pointsLabel={t('points')}
        scoreWidth={`${timed || holdClock ? '000s · ' : ''}00,000 ${t('points')}`}
        critical={critical}
      />
    );
  };
}
