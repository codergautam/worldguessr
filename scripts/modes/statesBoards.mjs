// The boards of the States quiz: one country each, with what counts as one of
// its states. Read by scripts/modes/buildStates.mjs, which turns Natural
// Earth's admin-1 file into public/modes/states/<cc>.json.
//
// A board's rows come straight from Natural Earth where its units are the
// ones people learn (US states, German Länder). Where Natural Earth is finer
// than that (French departments, Spanish and Italian provinces, UK local
// authorities), `group` names the unit each row belongs to and `groups` gives
// that unit its code and its names: the rows are merged into it.
//
// `unit` / `units` are the race's end screen words ("All 13 provinces and
// territories.", "About 4s a state."), so they must fit every unit on the
// board, territories and capital districts included.
//
// The order of BOARD_ORDER is the order of the country picker. It must match
// the `regions` of the kit's `states` mode (test/statesData.test.js checks).

export const BOARD_ORDER = ['US', 'CA', 'MX', 'BR', 'GB', 'DE', 'FR', 'ES', 'IT', 'NL', 'IN', 'AU'];

const n = (en, de = en, es = en, fr = en, ru = en) => ({ en, de, es, fr, ru });

export const BOARDS = {
  US: {
    // The 50 states. (The District of Columbia is not one.)
    unit: 'state', units: 'states',
    keep: (p) => p.type_en === 'State',
    // The lower 48 fill the first view; Alaska and Hawaii are a turn away.
    frame: [[-125, 24], [-66.5, 49.5]],
    starters: ['US-TX', 'US-CA', 'US-FL', 'US-NY'],
    finishers: ['US-AK', 'US-HI'],
    tolerance: 0.012,
  },
  CA: {
    // The 10 provinces and the 3 territories.
    unit: 'province or territory', units: 'provinces and territories',
    keep: () => true,
    starters: ['CA-ON', 'CA-QC', 'CA-BC', 'CA-AB'],
    // The Arctic coast is most of the file: a coarser line and no small islets.
    tolerance: 0.025,
    minRingKm2: 60,
    names: { 'CA-QC': n('Quebec', 'Québec', 'Quebec', 'Québec', 'Квебек') },
  },
  MX: {
    // The 31 states and Mexico City.
    unit: 'state', units: "of Mexico's states and Mexico City",
    keep: (p) => !!p.name,
    starters: ['MX-BCN', 'MX-YUC', 'MX-CHH', 'MX-JAL'],
    names: {
      'MX-DIF': n('Mexico City', 'Mexiko-Stadt', 'Ciudad de México', 'Mexico', 'Мехико'),
      'MX-MEX': n('State of Mexico', 'Estado de México', 'Estado de México', 'État de Mexico', 'Штат Мехико'),
      'MX-COA': n('Coahuila', 'Coahuila', 'Coahuila', 'Coahuila', 'Коауила'),
      'MX-VER': n('Veracruz', 'Veracruz', 'Veracruz', 'Veracruz', 'Веракрус'),
    },
  },
  BR: {
    // The 26 states and the Federal District.
    unit: 'state', units: "of Brazil's states and the Federal District",
    keep: () => true,
    starters: ['BR-AM', 'BR-SP', 'BR-RJ', 'BR-BA'],
    tolerance: 0.015,
    names: {
      'BR-DF': n('Federal District', 'Distrito Federal', 'Distrito Federal', 'District fédéral', 'Федеральный округ'),
      'BR-AC': n('Acre', 'Acre', 'Acre', 'Acre', 'Акри'),
      'BR-RJ': n('Rio de Janeiro', 'Rio de Janeiro', 'Río de Janeiro', 'Rio de Janeiro', 'Рио-де-Жанейро'),
      'BR-SP': n('São Paulo', 'São Paulo', 'São Paulo', 'São Paulo', 'Сан-Паулу'),
    },
  },
  GB: {
    // England's nine regions, and Scotland, Wales and Northern Ireland.
    unit: 'region', units: 'regions',
    keep: () => true,
    group: (p) => (p.geonunit === 'England' ? p.region : p.geonunit),
    groups: {
      'North East': { code: 'GB-NE', names: n('North East England', 'Nordostengland', 'Nordeste de Inglaterra', "Nord-Est de l'Angleterre", 'Северо-Восточная Англия') },
      'North West': { code: 'GB-NW', names: n('North West England', 'Nordwestengland', 'Noroeste de Inglaterra', "Nord-Ouest de l'Angleterre", 'Северо-Западная Англия') },
      'Yorkshire and the Humber': { code: 'GB-YH', names: n('Yorkshire and the Humber', 'Yorkshire and the Humber', 'Yorkshire y Humber', 'Yorkshire-et-Humber', 'Йоркшир и Хамбер') },
      'East Midlands': { code: 'GB-EM', names: n('East Midlands', 'East Midlands', 'Midlands Orientales', "Midlands de l'Est", 'Восточный Мидленд') },
      'West Midlands': { code: 'GB-WM', names: n('West Midlands', 'West Midlands', 'Midlands Occidentales', "Midlands de l'Ouest", 'Западный Мидленд') },
      East: { code: 'GB-EE', names: n('East of England', 'Ostengland', 'Este de Inglaterra', "Est de l'Angleterre", 'Восточная Англия') },
      'Greater London': { code: 'GB-LN', names: n('London', 'London', 'Londres', 'Londres', 'Лондон') },
      'South East': { code: 'GB-SE', names: n('South East England', 'Südostengland', 'Sudeste de Inglaterra', "Sud-Est de l'Angleterre", 'Юго-Восточная Англия') },
      'South West': { code: 'GB-SW', names: n('South West England', 'Südwestengland', 'Sudoeste de Inglaterra', "Sud-Ouest de l'Angleterre", 'Юго-Западная Англия') },
      Scotland: { code: 'GB-SCT', names: n('Scotland', 'Schottland', 'Escocia', 'Écosse', 'Шотландия') },
      Wales: { code: 'GB-WLS', names: n('Wales', 'Wales', 'Gales', 'Pays de Galles', 'Уэльс') },
      'Northern Ireland': { code: 'GB-NIR', names: n('Northern Ireland', 'Nordirland', 'Irlanda del Norte', 'Irlande du Nord', 'Северная Ирландия') },
    },
    starters: ['GB-SCT', 'GB-WLS', 'GB-NIR', 'GB-LN'],
  },
  DE: {
    unit: 'state', units: 'states',
    keep: () => true,
    starters: ['DE-BY', 'DE-NW', 'DE-BW', 'DE-SN'],
    tolerance: 0.008,
    names: {
      'DE-HB': n('Bremen', 'Bremen', 'Bremen', 'Brême', 'Бремен'),
      'DE-MV': n('Mecklenburg-Western Pomerania', 'Mecklenburg-Vorpommern', 'Mecklemburgo-Pomerania Occidental', 'Mecklembourg-Poméranie-Occidentale', 'Мекленбург-Передняя Померания'),
    },
  },
  FR: {
    // The 13 regions of mainland France and Corsica.
    unit: 'region', units: 'regions',
    keep: (p) => p.type_en === 'Metropolitan department',
    group: (p) => p.region,
    groups: {
      'Auvergne-Rhône-Alpes': { code: 'FR-ARA', names: n('Auvergne-Rhône-Alpes', 'Auvergne-Rhône-Alpes', 'Auvernia-Ródano-Alpes', 'Auvergne-Rhône-Alpes', 'Овернь-Рона-Альпы') },
      'Bourgogne-Franche-Comté': { code: 'FR-BFC', names: n('Bourgogne-Franche-Comté', 'Burgund-Franche-Comté', 'Borgoña-Franco Condado', 'Bourgogne-Franche-Comté', 'Бургундия-Франш-Конте') },
      Bretagne: { code: 'FR-BRE', names: n('Brittany', 'Bretagne', 'Bretaña', 'Bretagne', 'Бретань') },
      'Centre-Val de Loire': { code: 'FR-CVL', names: n('Centre-Val de Loire', 'Centre-Val de Loire', 'Centro-Valle de Loira', 'Centre-Val de Loire', 'Центр-Долина Луары') },
      Corse: { code: 'FR-20R', names: n('Corsica', 'Korsika', 'Córcega', 'Corse', 'Корсика') },
      'Grand Est': { code: 'FR-GES', names: n('Grand Est', 'Grand Est', 'Gran Este', 'Grand Est', 'Гранд-Эст') },
      'Hauts-de-France': { code: 'FR-HDF', names: n('Hauts-de-France', 'Hauts-de-France', 'Alta Francia', 'Hauts-de-France', 'О-де-Франс') },
      'Île-de-France': { code: 'FR-IDF', names: n('Île-de-France', 'Île-de-France', 'Isla de Francia', 'Île-de-France', 'Иль-де-Франс') },
      Normandie: { code: 'FR-NOR', names: n('Normandy', 'Normandie', 'Normandía', 'Normandie', 'Нормандия') },
      'Nouvelle-Aquitaine': { code: 'FR-NAQ', names: n('Nouvelle-Aquitaine', 'Nouvelle-Aquitaine', 'Nueva Aquitania', 'Nouvelle-Aquitaine', 'Новая Аквитания') },
      Occitanie: { code: 'FR-OCC', names: n('Occitanie', 'Okzitanien', 'Occitania', 'Occitanie', 'Окситания') },
      'Pays de la Loire': { code: 'FR-PDL', names: n('Pays de la Loire', 'Pays de la Loire', 'Países del Loira', 'Pays de la Loire', 'Земли Луары') },
      "Provence-Alpes-Côte-d'Azur": { code: 'FR-PAC', names: n("Provence-Alpes-Côte d'Azur", "Provence-Alpes-Côte d'Azur", 'Provenza-Alpes-Costa Azul', "Provence-Alpes-Côte d'Azur", 'Прованс-Альпы-Лазурный Берег') },
    },
    starters: ['FR-BRE', 'FR-NOR', 'FR-IDF', 'FR-20R'],
  },
  ES: {
    // The 17 autonomous communities. (Ceuta and Melilla are cities.)
    unit: 'region', units: 'regions',
    keep: (p) => p.type_en === 'Autonomous Community',
    group: (p) => p.region,
    groups: {
      'Andalucía': { code: 'ES-AN', names: n('Andalusia', 'Andalusien', 'Andalucía', 'Andalousie', 'Андалусия') },
      'Aragón': { code: 'ES-AR', names: n('Aragon', 'Aragonien', 'Aragón', 'Aragon', 'Арагон') },
      Asturias: { code: 'ES-AS', names: n('Asturias', 'Asturien', 'Asturias', 'Asturies', 'Астурия') },
      'Islas Baleares': { code: 'ES-IB', names: n('Balearic Islands', 'Balearen', 'Islas Baleares', 'Îles Baléares', 'Балеарские острова') },
      'País Vasco': { code: 'ES-PV', names: n('Basque Country', 'Baskenland', 'País Vasco', 'Pays basque', 'Страна Басков') },
      'Canary Is.': { code: 'ES-CN', names: n('Canary Islands', 'Kanarische Inseln', 'Canarias', 'Îles Canaries', 'Канарские острова') },
      Cantabria: { code: 'ES-CB', names: n('Cantabria', 'Kantabrien', 'Cantabria', 'Cantabrie', 'Кантабрия') },
      'Castilla y León': { code: 'ES-CL', names: n('Castile and León', 'Kastilien und León', 'Castilla y León', 'Castille-et-León', 'Кастилия и Леон') },
      'Castilla-La Mancha': { code: 'ES-CM', names: n('Castilla-La Mancha', 'Kastilien-La Mancha', 'Castilla-La Mancha', 'Castille-La Manche', 'Кастилия-Ла-Манча') },
      'Cataluña': { code: 'ES-CT', names: n('Catalonia', 'Katalonien', 'Cataluña', 'Catalogne', 'Каталония') },
      Extremadura: { code: 'ES-EX', names: n('Extremadura', 'Extremadura', 'Extremadura', 'Estrémadure', 'Эстремадура') },
      Galicia: { code: 'ES-GA', names: n('Galicia', 'Galicien', 'Galicia', 'Galice', 'Галисия') },
      'La Rioja': { code: 'ES-RI', names: n('La Rioja', 'La Rioja', 'La Rioja', 'La Rioja', 'Риоха') },
      Madrid: { code: 'ES-MD', names: n('Madrid', 'Madrid', 'Madrid', 'Madrid', 'Мадрид') },
      Murcia: { code: 'ES-MC', names: n('Murcia', 'Murcia', 'Murcia', 'Murcie', 'Мурсия') },
      'Foral de Navarra': { code: 'ES-NC', names: n('Navarre', 'Navarra', 'Navarra', 'Navarre', 'Наварра') },
      Valenciana: { code: 'ES-VC', names: n('Valencia', 'Valencia', 'Comunidad Valenciana', 'Valence', 'Валенсия') },
    },
    // The mainland and the Balearics fill the first view; the Canaries are a pan away.
    frame: [[-9.6, 35.8], [4.6, 44.0]],
    starters: ['ES-AN', 'ES-CT', 'ES-MD', 'ES-GA'],
  },
  IT: {
    unit: 'region', units: 'regions',
    keep: () => true,
    group: (p) => p.region,
    groups: {
      Abruzzo: { code: 'IT-65', names: n('Abruzzo', 'Abruzzen', 'Abruzos', 'Abruzzes', 'Абруццо') },
      Basilicata: { code: 'IT-77', names: n('Basilicata', 'Basilikata', 'Basilicata', 'Basilicate', 'Базиликата') },
      Calabria: { code: 'IT-78', names: n('Calabria', 'Kalabrien', 'Calabria', 'Calabre', 'Калабрия') },
      Campania: { code: 'IT-72', names: n('Campania', 'Kampanien', 'Campania', 'Campanie', 'Кампания') },
      'Emilia-Romagna': { code: 'IT-45', names: n('Emilia-Romagna', 'Emilia-Romagna', 'Emilia-Romaña', 'Émilie-Romagne', 'Эмилия-Романья') },
      'Friuli-Venezia Giulia': { code: 'IT-36', names: n('Friuli-Venezia Giulia', 'Friaul-Julisch Venetien', 'Friuli-Venecia Julia', 'Frioul-Vénétie Julienne', 'Фриули-Венеция-Джулия') },
      Lazio: { code: 'IT-62', names: n('Lazio', 'Latium', 'Lacio', 'Latium', 'Лацио') },
      Liguria: { code: 'IT-42', names: n('Liguria', 'Ligurien', 'Liguria', 'Ligurie', 'Лигурия') },
      Lombardia: { code: 'IT-25', names: n('Lombardy', 'Lombardei', 'Lombardía', 'Lombardie', 'Ломбардия') },
      Marche: { code: 'IT-57', names: n('Marche', 'Marken', 'Marcas', 'Marches', 'Марке') },
      Molise: { code: 'IT-67', names: n('Molise', 'Molise', 'Molise', 'Molise', 'Молизе') },
      Piemonte: { code: 'IT-21', names: n('Piedmont', 'Piemont', 'Piamonte', 'Piémont', 'Пьемонт') },
      Apulia: { code: 'IT-75', names: n('Apulia', 'Apulien', 'Apulia', 'Pouilles', 'Апулия') },
      Sardegna: { code: 'IT-88', names: n('Sardinia', 'Sardinien', 'Cerdeña', 'Sardaigne', 'Сардиния') },
      Sicily: { code: 'IT-82', names: n('Sicily', 'Sizilien', 'Sicilia', 'Sicile', 'Сицилия') },
      Toscana: { code: 'IT-52', names: n('Tuscany', 'Toskana', 'Toscana', 'Toscane', 'Тоскана') },
      'Trentino-Alto Adige': { code: 'IT-32', names: n('Trentino-South Tyrol', 'Trentino-Südtirol', 'Trentino-Alto Adigio', 'Trentin-Haut-Adige', 'Трентино-Альто-Адидже') },
      Umbria: { code: 'IT-55', names: n('Umbria', 'Umbrien', 'Umbría', 'Ombrie', 'Умбрия') },
      "Valle d'Aosta": { code: 'IT-23', names: n('Aosta Valley', 'Aostatal', 'Valle de Aosta', "Vallée d'Aoste", 'Валле-д’Аоста') },
      Veneto: { code: 'IT-34', names: n('Veneto', 'Venetien', 'Véneto', 'Vénétie', 'Венето') },
    },
    starters: ['IT-82', 'IT-88', 'IT-52', 'IT-25'],
  },
  NL: {
    // The 12 provinces. (The Caribbean municipalities are not on this board.)
    unit: 'province', units: 'provinces',
    keep: (p) => p.type_en === 'Province',
    starters: ['NL-NH', 'NL-ZH', 'NL-FR', 'NL-LI'],
    tolerance: 0.004,
  },
  IN: {
    // The 28 states and the 8 union territories.
    unit: 'state or territory', units: 'states and territories',
    keep: () => true,
    starters: ['IN-RJ', 'IN-MH', 'IN-KL', 'IN-TN', 'IN-GJ'],
    names: {
      'IN-OR': n('Odisha', 'Odisha', 'Odisha', 'Odisha', 'Одиша'),
      'IN-PY': n('Puducherry', 'Puducherry', 'Puducherry', 'Pondichéry', 'Пондичерри'),
    },
  },
  AU: {
    // The six states, the Northern Territory and the Capital Territory.
    unit: 'state or territory', units: 'states and territories',
    keep: (p) => !/~$/.test(p.iso_3166_2) && p.name !== 'Lord Howe Island',
    starters: ['AU-WA', 'AU-QLD', 'AU-NSW', 'AU-TAS'],
    tolerance: 0.015,
  },
};
