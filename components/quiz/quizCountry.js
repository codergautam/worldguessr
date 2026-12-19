import timezoneToCountry from '../../serverUtils/timezoneToCountry';

export function quizCountry(session) {
  if (session?.token?.countryCode) return session.token.countryCode;
  if (typeof window === 'undefined') return null;
  return timezoneToCountry(Intl.DateTimeFormat().resolvedOptions().timeZone);
}
