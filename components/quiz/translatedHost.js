// The round screens' facts and capital names in the player's language, from
// public/modes/facts/<lang>.json ({ capitalNames, countries, capitals }, keyed
// by country code; each list has the kit's English count and order). English
// keeps the kit's own. Web loads the file (KitRounds), the app's page has it
// inline (embed/quizEntry.jsx); both hand the kit what this returns.
//
// `data`: the file once loaded (null before), for the names the card needs at
// once; `load()`: a promise of it; `cityIntel`: the host's photo lookup.
export function translatedHost({ lang, data, load, cityIntel }) {
  if (!lang || lang.startsWith('en')) return { cityIntel };
  const file = () => (data ? Promise.resolve(data) : load().catch(() => null));
  return {
    countryFacts: () => file().then((d) => d?.countries || {}),
    capitalName: (code) => data?.capitalNames?.[code] || null,
    // The result card: the photo from the host, the name and a fact from the file.
    cityIntel: (place) => Promise.all([cityIntel ? cityIntel(place).catch(() => null) : null, file()]).then(([base, d]) => {
      if (!d) return base;
      const list = d.capitals?.[place.code];
      return {
        ...(base || {}),
        title: d.capitalNames?.[place.code] || base?.title,
        fact: list?.length ? list[Math.floor(Math.random() * list.length)] : base?.fact,
      };
    }),
  };
}
