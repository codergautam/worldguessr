import { getLocales } from 'expo-localization';
import { useAuthStore } from '../../store/authStore';

export function useQuizCountry() {
  const country = useAuthStore(s => s.user?.countryCode);
  return country || getLocales()[0]?.regionCode;
}
