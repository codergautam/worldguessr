import { Alert } from 'react-native';
import { partyEntryWarning } from '@shared/game/leaveConfirmation';
import { t } from '../shared';
import { useMultiplayerStore } from '../store/multiplayerStore';

export function confirmPartyEntry(code: string, send: (fromGameId?: string) => boolean, from?: string) {
  const game = useMultiplayerStore.getState().gameData;
  const prompt = partyEntryWarning(game, code);
  const sendEntry = () => {
    const live = useMultiplayerStore.getState();
    const current = live.gameData;
    if (current?.gameId !== game?.gameId || current?.runId !== game?.runId || current?.host !== game?.host
      || partyEntryWarning(current, code) !== prompt || !send(game?.gameId)) {
      live.pushToast({ key: 'errorOccurredTryAgain', toastType: 'error' });
    }
  };
  if (!prompt) {
    sendEntry();
    return;
  }
  // The duel warning names the inviter; a link has none.
  const message = prompt === 'acceptInviteWarning' && !from ? 'leaveMatchWarning' : prompt;
  Alert.alert(t('areYouSure'), t(message, { from }), [
    { text: t('cancel'), style: 'cancel' },
    { text: t('join'), style: 'destructive', onPress: sendEntry },
  ]);
}
