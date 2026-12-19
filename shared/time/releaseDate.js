// Changelogs use M/D/YYYY. Parse as a local calendar day on both web and Hermes.
export function releaseDate(date, lang) {
  const [month, day, year] = date.split('/').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(lang);
}
