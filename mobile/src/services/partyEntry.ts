import { Alert } from 'react-native';
import { isLiveDuel, partyEntryWarning } from '@shared/game/leaveConfirmation';
import { t } from '../shared';
import { useMultiplayerStore } from '../store/multiplayerStore';

export function confirmPartyEntry(code: string, send: (fromGameId?: string) => boolean) {
  const game = useMultiplayerStore.getState().gameData;
  if (isLiveDuel(game)) return;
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
  Alert.alert(t('areYouSure'), t(prompt), [
    { text: t('cancel'), style: 'cancel' },
    { text: t('join'), style: 'destructive', onPress: sendEntry },
  ]);
}
