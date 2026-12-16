// Dev builds only: solo quiz runs of a few rounds (races: a few places), so the
// end screens are quick to reach. Toggled on app/dev/quiz-ends. Short runs
// save no best and post no run (embed/quizEntry.jsx).
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'wg_dev_quiz_short';
let rounds = 0;
if (__DEV__) AsyncStorage.getItem(KEY).then((v) => { rounds = Number(v) || 0; }).catch(() => {});

export const devShortRounds = () => (__DEV__ ? rounds : 0);

export function setDevShortRounds(n: number) {
  rounds = n;
  AsyncStorage.setItem(KEY, String(n)).catch(() => {});
}
