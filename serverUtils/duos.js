import Duo from '../models/Duo.js';

/**
 * Pairs of account ids that played on the same team in a saved 2v2, with the
 * team's result. Only all-human games count: a seat without an account is a
 * guest or a bot, and a win over bots is not a duo result.
 *
 * @param {Array<{accountId: string|null, team: string|null}>} players
 * @param {{winningTeam: string|null, isDraw: boolean}} result
 * @returns {Array<{a: string, b: string, outcome: 'win'|'loss'|'tie', team: string}>}
 */
export function duoResults(players, { winningTeam, isDraw }) {
  if (players.length !== 4 || players.some(p => !p.accountId || !p.team)) return [];
  if (!isDraw && !winningTeam) return [];
  const out = [];
  for (const team of ['a', 'b']) {
    const ids = players.filter(p => p.team === team).map(p => String(p.accountId));
    if (ids.length !== 2 || ids[0] === ids[1]) continue;
    const [a, b] = ids.sort();
    out.push({ a, b, team, outcome: isDraw ? 'tie' : team === winningTeam ? 'win' : 'loss' });
  }
  return out;
}

const INC_FIELD = { win: 'wins', loss: 'losses', tie: 'ties' };

/**
 * Add one finished 2v2 to both teams' duo rows.
 * @param {ReturnType<typeof duoResults>} results
 * @param {Map<string, string|null>} countryById current flag of each account
 */
export async function recordDuoResults(results, countryById, playedAt = new Date()) {
  if (!results.length) return;
  await Duo.bulkWrite(results.map(({ a, b, outcome }) => {
    const aCountry = countryById.get(a) || null;
    const bCountry = countryById.get(b) || null;
    return {
      updateOne: {
        filter: { a, b },
        update: {
          $inc: { [INC_FIELD[outcome]]: 1 },
          $set: { aCountry, bCountry, country: aCountry && aCountry === bCountry ? aCountry : null, lastPlayedAt: playedAt },
        },
        upsert: true,
      },
    };
  }), { ordered: false });
}

/** Refresh one account's flag on every duo row it is part of. */
export async function syncDuoCountry(accountId, countryCode) {
  const id = String(accountId);
  const code = countryCode || null;
  const shared = (other) => ({ $cond: [{ $and: [{ $ne: [code, null] }, { $eq: [other, code] }] }, code, null] });
  await Promise.all([
    Duo.updateMany({ a: id }, [{ $set: { aCountry: code, country: shared('$bCountry') } }]),
    Duo.updateMany({ b: id }, [{ $set: { bCountry: code, country: shared('$aCountry') } }]),
  ]);
}
