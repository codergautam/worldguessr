// Render the guide, map examples and related links with the page.
// Opening a dialog only changes visibility.

import { asset, localizedPath } from '@/lib/basePath';
import NextImage from 'next/image';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { IoChevronDown, IoClose, IoOpenOutline, IoPlay } from 'react-icons/io5';
import { useTranslation } from '@/components/useTranslations';
import { QUIZ_IDS, QUIZ_PATHS, quizKey, quizOf } from '../modes/quizClient';
import { loadQuizBoard } from '../modes/loadShapes';
import { QUIZ_LANDINGS, landingForBoard, landingPath, landingKey } from '../../shared/modes/landings.js';
import { regionLabel } from '../../shared/modes/client.js';
import nameFromCode from '../utils/nameFromCode';
import useQuizLeaderboard from './useQuizLeaderboard';

const LANDING_BAND = 56;
const LANDING_GAP = 16;
const CAPITALS_LIST = {
  en: 'https://en.wikipedia.org/wiki/List_of_national_capitals',
  de: 'https://de.wikipedia.org/wiki/Liste_der_Hauptstädte_der_Erde',
  es: 'https://es.wikipedia.org/wiki/Anexo:Capitales_de_Estado',
  fr: 'https://fr.wikipedia.org/wiki/Liste_des_capitales_du_monde',
  ru: 'https://ru.wikipedia.org/wiki/Список_столиц_государств',
};

function QuizDialog({ dialogRef, onClose, title, children }) {
  const { t } = useTranslation('common');
  return (
    <dialog ref={dialogRef} className="quizInstructions" aria-label={title} onClose={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) dialogRef.current.close(); }}>
      <div>
        <header>
          <h2>{title}</h2>
          <button type="button" aria-label={t('close')} onClick={() => dialogRef.current.close()}><IoClose /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function QuizAbout({ dialogRef, onClose }) {
  const { t: text, lang } = useTranslation('common');
  const resources = [
    ['quizWorldMap', 'https://www.un.org/geospatial/sites/default/files/files/documents/2025/Mar/world_map_4651_r4_jul26.pdf'],
    ['quizCapitalsList', CAPITALS_LIST[lang] || CAPITALS_LIST.en],
    ['quizCompareSizes', 'https://thetruesize.com/'],
  ];
  const faq = [1, 2, 3, 4].map((n) => ({ q: text(`quizzesFaq${n}Q`), a: text(`quizzesFaq${n}A`) }));
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faq.map(({ q, a }) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
  };
  return (
    <QuizDialog dialogRef={dialogRef} title={text('quizzesHeading')} onClose={onClose}>
      <article className="quizGuide" aria-label={text('quizzesHeading')}>
        <p>{text('quizCountriesGuide')}</p>

        <h3>{text('quizMissGuideTitle')}</h3>
        <p>{text('quizMissGuide')}</p>
        <p>{text('quizFlagGuide')}</p>
        <figure>
          <img src={asset(`/modes/guide/${lang}/miss.webp`)} alt={text('quizMissGuideAlt')} loading="lazy" width="885" height="561" />
          <figcaption>{text('quizMissGuideCaption')}</figcaption>
        </figure>

        <h3>{text('quizStatesGuideTitle')}</h3>
        <p>{text('quizStatesGuide')}</p>
        <p>{text('quizHintGuide')}</p>

        <h3>{text('quizShapesGuideTitle')}</h3>
        <p>{text('quizShapesGuide')}</p>
        <p>{text('quizShapesScoring')}</p>

        <h3>{text('quizCapitalsGuideTitle')}</h3>
        <p>{text('quizCapitalsGuide')}</p>
        <p>{text('quizCapitalsScoring')}</p>

        <h3>{text('quizPracticeGuideTitle')}</h3>
        <p>{text('quizPracticeGuide')}</p>
        <p>{text('quizPracticeExample')}</p>
      </article>
      <section className="quizAbout__resources">
        <h3>{text('quizStudyTools')}</h3>
        {resources.map(([key, href]) => (
          <a key={key} href={href} target="_blank" rel="noopener noreferrer">
            {text(key)}<IoOpenOutline aria-hidden="true" />
          </a>
        ))}
      </section>
      <section className="quizAbout__faq">
        <h3>{text('aboutFaqTitle')}</h3>
        {faq.map(({ q, a }) => (
          <details key={q}>
            <summary>{q}<IoChevronDown aria-hidden="true" /></summary>
            <p>{a}</p>
          </details>
        ))}
      </section>
      <details className="quizAbout__maps">
        <summary>{text('quizzesAll')}<IoChevronDown aria-hidden="true" /></summary>
        {QUIZ_IDS.map((id) => (
          <section key={id}>
            <h3><a href={localizedPath(QUIZ_PATHS[id], lang)}>{text(quizKey(id, 'Heading'))}</a></h3>
            <ul className="quizAbout__more">
              {QUIZ_LANDINGS.filter((l) => l.mode === id).map((l) => (
                <li key={l.slug}>
                  <a href={localizedPath(landingPath(l), lang)} aria-label={text(landingKey(l, 'Heading'))}>
                    {regionLabel(id, l.region, { t: text, countryName: (code) => nameFromCode(code, lang) })}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </details>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, '\\u003c') }} />
    </QuizDialog>
  );
}

export function QuizIntro({ run, page, secret, onLogin, onPlay, leaving = false, onInsets, globeVisible }) {
  const { t: text } = useTranslation('common');
  const { mode, region, islands } = run;
  const globe = quizOf(mode).input === 'map';
  // Fetch alongside the round bundle. KitRounds shares the in-flight
  // request and owns retries. The browser knows the visitor's States board.
  const [board, setBoard] = useState('pending');
  const [queued, setQueued] = useState(false);
  useEffect(() => {
    loadQuizBoard(mode, region).then(() => setBoard('loaded'), () => setBoard('failed'));
  }, [mode, region]);
  // Keep an early Play in standby until the globe fades in. On failure
  // hand off to KitRounds so the normal retry control is available.
  const loading = globe && !globeVisible && board !== 'failed';
  const play = () => loading ? setQueued(true) : onPlay();
  useEffect(() => {
    if (!queued || leaving || board === 'pending') return;
    if (!loading) { onPlay(); return; }
    // A missing animation event must never trap the player on the intro.
    const timer = setTimeout(onPlay, 3500);
    return () => clearTimeout(timer);
  }, [queued, loading, leaving, board, onPlay]);
  const label = (part) => text(page ? landingKey(page, part) : quizKey(mode, part));
  const { topButton, topDialog } = useQuizLeaderboard({ secret, onLogin, mode, region, islands, onPlay: play, busy: leaving || queued });
  return (
    <LandingIntro heading={label('Heading')} intro={label('Intro')} onPlay={play} leaving={leaving} onInsets={onInsets}
      globe={globe} queued={queued}>
      <div className="quizLanding__links" inert={queued || undefined}>
        <QuizInstructions mode={mode} page={page} />
        {topButton}
      </div>
      {topDialog}
    </LandingIntro>
  );
}

function QuizExample({ example }) {
  const { t } = useTranslation('common');
  const nameKey = landingKey(example, 'Example');
  const name = t(nameKey);
  // Use the right side of the 360×126 illustration for named prompts.
  // Its left side has an English label. Silhouettes use the whole drawing.
  const named = name !== nameKey;
  return (
    <figure className="quizExample">
      <div aria-hidden="true">
        {named && <span>{name}</span>}
        <svg viewBox={named ? '126 0 234 126' : '0 0 360 126'}>
          <use href={asset('/modes/quiz-examples.svg') + '#' + example.key} width="360" height="126" />
        </svg>
      </div>
      <figcaption>{t(landingKey(example, 'Tip'))}</figcaption>
    </figure>
  );
}

function QuizInstructions({ mode, page }) {
  const { t: text, lang } = useTranslation('common');
  const dialog = useRef(null);
  const example = page || QUIZ_LANDINGS.find((l) => l.mode === mode);
  return (
    <>
      <button className="quizInstructionsLink" type="button" aria-haspopup="dialog" onClick={() => dialog.current.showModal()}>
        {text('howToPlay')}
      </button>
      <QuizDialog dialogRef={dialog} title={text('howToPlay')}>
        <p>{text(quizKey(mode, 'HowTo'))}</p>
        {example && <QuizExample example={example} />}
        <h3>{text(quizOf(mode).race ? 'quizTimeHints' : 'scoring')}</h3>
        <p>{text(quizKey(mode, 'Scoring'))}</p>
        <nav aria-labelledby="quizRelatedTitle">
          <h3 id="quizRelatedTitle">{text('moreQuizzes')}</h3>
          <ul className="quizAbout__more">
            {mode === 'countries' && !page && ['Europe', 'Africa'].map((region) => {
              const related = landingForBoard(mode, region);
              return (
                <li key={region}>
                  <a href={localizedPath(landingPath(related), lang)}>{text(landingKey(related, 'Heading'))}</a>
                </li>
              );
            })}
            {QUIZ_IDS.filter((id) => id !== mode).map((id) => {
              const related = page && landingForBoard(id, page.region);
              return (
                <li key={id}>
                  <a href={localizedPath(related ? landingPath(related) : QUIZ_PATHS[id], lang)}>
                    {text(related ? landingKey(related, 'Heading') : quizKey(id, 'Heading'))}
                  </a>
                </li>
              );
            })}
            <li><a href={localizedPath('/quizzes', lang)}>{text('quizzesAll')}</a></li>
          </ul>
        </nav>
      </QuizDialog>
    </>
  );
}

// The title screen itself: a name, one line and Play over whatever game is
// behind it. Also the Country Guesser page's (components/home.js).
// `poster`: a still of the game's first view ({ src, srcSet }) covering the
// live game; `posterOut` fades it into the live view once that has loaded.
// `onInsets(insets)`: the screen the words cover, for the planet to frame
// itself above them (the kit's insets); kept current as the window resizes.
export function LandingIntro({ children, heading, intro, onPlay, leaving = false, poster = null, posterOut = false, onInsets, globe = false, queued = false }) {
  const { t: text } = useTranslation('common');
  const bodyRef = useRef(null);
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!onInsets || !body) return undefined;
    // offsetTop, not the box on screen: the words rise in with a transform.
    // A phone on its side has them on the right (styles/quiz.css).
    const measure = () => {
      const root = body.offsetParent;
      const side = getComputedStyle(root).getPropertyValue('--landing-side').trim() === '1';
      onInsets(side
        ? { top: LANDING_BAND, right: root.clientWidth - body.offsetLeft, bottom: 0, left: 0 }
        : { top: LANDING_BAND, right: 0, bottom: root.clientHeight - body.offsetTop + LANDING_GAP, left: 0 });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(body);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [onInsets]);
  const cls = `quizLanding${poster ? ' quizLanding--poster' : ''}${leaving ? ' quizLanding--leaving' : ''}`;
  return (
    <div className={cls}>
      {globe && (
        <div className="quizLanding__sky" style={{ marginTop: LANDING_BAND, '--landing-gap': `${LANDING_GAP}px` }}>
          <NextImage.default className="quizLanding__globe" src={asset('/modes/landing-globe.webp')} alt="" width={431} height={431} priority fetchPriority="high" draggable={false} />
        </div>
      )}
      {poster && <img className={`quizLanding__poster${posterOut ? ' quizLanding__poster--out' : ''}`} src={poster.src} srcSet={poster.srcSet} sizes="calc(200vh + 600px)" alt="" fetchPriority="high" decoding="async" draggable={false} style={{ backgroundImage: `url(${poster.src})` }} />}
      <div className="quizLanding__wash" aria-hidden="true" />
      <div className="quizLanding__body" ref={bodyRef}>
        <h1 className="quizLanding__title">{heading}</h1>
        <p className="quizLanding__text">{intro}</p>
        <button type="button" className="quizLanding__play" onClick={onPlay} disabled={leaving || queued} autoFocus>
          {queued ? text('loading') : <>{text('quizPlay')}<IoPlay aria-hidden="true" /></>}
        </button>
        {children}
      </div>
    </div>
  );
}
