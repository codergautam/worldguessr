function standingGroup(seat) {
  if (seat.elapsedMs !== null) return 0;
  return seat.left ? 2 : 1;
}

function compareSeats(a, b) {
  const group = standingGroup(a);
  const groupDifference = group - standingGroup(b);
  if (groupDifference) return groupDifference;
  if (group === 0) return a.elapsedMs - b.elapsedMs;
  if (group === 2) return 0;
  return b.count - a.count || (a.advancedAt ?? 0) - (b.advancedAt ?? 0);
}

export function standings(race) {
  const ordered = [...race.seats].sort(compareSeats);
  let rank = 1;
  return ordered.map((seat, index) => {
    if (index > 0 && compareSeats(ordered[index - 1], seat) !== 0) rank = index + 1;
    return { ...seat, rank: standingGroup(seat) === 2 ? null : rank };
  });
}
