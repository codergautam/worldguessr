// DuckMath shares the export settings but does not load the Poki SDK.
export const isPokiBuild = process.env.NEXT_PUBLIC_POKI === 'true'
  && process.env.NEXT_PUBLIC_DUCKMATH !== 'true';

export function betweenPokiRounds(game) {
  return !!game && !game.done && game.round >= 1 && game.round < game.totalRounds;
}

// One record of what the SDK was told, shared by Home's gameplay effect and
// the rewarded hint, so a rewarded break can stop and restore gameplay
// without the two sending duplicate or out-of-order events.
let reported = false;
let wanted = false;
let rewardedOpen = false;

export function reportPokiGameplay(sdk, active) {
  wanted = !!active;
  // Poki forbids SDK events while an ad is showing; the break restores the
  // wanted state when it closes.
  if (rewardedOpen || reported === wanted) return;
  if (wanted) sdk.gameplayStart();
  else sdk.gameplayStop();
  reported = wanted;
}

export async function requestPokiHint(sdk, duckAudio) {
  if (reported) {
    sdk.gameplayStop();
    reported = false;
  }
  rewardedOpen = true;
  duckAudio(true);
  try {
    return await sdk.rewardedBreak() === true;
  } catch {
    return false;
  } finally {
    duckAudio(false);
    rewardedOpen = false;
    try { reportPokiGameplay(sdk, wanted); } catch { }
  }
}
