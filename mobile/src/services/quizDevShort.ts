// Dev builds only: short solo quiz runs, or runs that open on their end screen
// (shared/dev/quizDevShort.js lists the settings). Picked on app/dev/quiz-ends.
// These runs save no best and post no run (embed/quizEntry.jsx).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { QUIZ_TEST_ROUNDS } from '@shared/dev/quizDevShort';

const KEY = 'wg_dev_quiz_short';
let setting = '0';
if (__DEV__) AsyncStorage.getItem(KEY).then((v) => { if (v) setting = v; }).catch(() => {});

export const devQuizShort = () => QUIZ_TEST_ROUNDS ? String(QUIZ_TEST_ROUNDS) : (__DEV__ ? setting : '0');

export function setDevQuizShort(value: string) {
  setting = value;
  AsyncStorage.setItem(KEY, value).catch(() => {});
}
