import mongoose from 'mongoose';

// Lifetime ranked 2v2 record of two accounts playing on the same team. One row
// per unordered pair: `a` is the smaller account id, so the same two players
// always land on the same row whichever seat each took. A player has a row per
// partner. Written by ws/classes/Game.js saveTeamDuelToMongoDB through
// serverUtils/duos.js, read by the Duos board in api/leaderboard.js.
//
// `aCountry`/`bCountry` are copies of each player's flag so the board can filter
// by country with an index. They are refreshed on every game the pair plays and
// by api/updateCountryCode.js. `country` is the flag both share, null otherwise.
const duoSchema = new mongoose.Schema({
  a: { type: String, required: true },
  b: { type: String, required: true },
  aCountry: { type: String, default: null },
  bCountry: { type: String, default: null },
  country: { type: String, default: null },
  wins: { type: Number, default: 0 },
  losses: { type: Number, default: 0 },
  ties: { type: Number, default: 0 },
  refundedGames: { type: [mongoose.Schema.Types.ObjectId], default: undefined, select: false },
  lastPlayedAt: { type: Date, default: null },
});

duoSchema.index({ a: 1, b: 1 }, { unique: true });
duoSchema.index({ b: 1 });
// Board order is wins, then fewer losses. a/b are in the keys so the rank count
// can drop hidden accounts without fetching documents.
duoSchema.index({ wins: -1, losses: 1, a: 1, b: 1 });
duoSchema.index({ country: 1, wins: -1, losses: 1, a: 1, b: 1 });

const Duo = mongoose.models.Duo || mongoose.model('Duo', duoSchema);

export default Duo;
