// Render the guide, map examples and related links with the page.
// Opening a dialog only changes visibility.

import { asset, localizedPath } from '@/lib/basePath';
import { useLayoutEffect, useRef } from 'react';
import { IoClose, IoPlay } from 'react-icons/io5';
import { useTranslation } from '@/components/useTranslations';
import { QUIZ_IDS, QUIZ_PATHS, quizKey, quizOf } from '../modes/quizClient';
import { QUIZ_LANDINGS, landingForBoard, landingPath, landingKey } from '../../shared/modes/landings.js';
import { regionLabel } from '../../shared/modes/client.js';
import nameFromCode from '../utils/nameFromCode';
import useQuizLeaderboard from './useQuizLeaderboard';

const LANDING_BAND = 56;
const LANDING_GAP = 16;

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
  const faq = [1, 2, 3, 4].map((n) => ({ q: text(`quizzesFaq${n}Q`), a: text(`quizzesFaq${n}A`) }));
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faq.map(({ q, a }) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
  };
  return (
    <QuizDialog dialogRef={dialogRef} title={text('quizzesHeading')} onClose={onClose}>
      <p>{text('quizzesIntro')}</p>
      {QUIZ_IDS.map((id) => {
        const boards = QUIZ_LANDINGS.filter((l) => l.mode === id);
        return (
          <section className="quizAbout__mode" key={id}>
            <img src={asset(`/modes/tiles/${id}.png`)} alt="" loading="lazy" width="52" height="40" />
            <div>
              <h3><a href={localizedPath(QUIZ_PATHS[id], lang)}>{text(quizKey(id))}</a></h3>
              <p>{text(quizKey(id, 'Guide'))}</p>
              {boards.length > 0 && (
                <details>
                  <summary>{text('quizzesChooseMap')}</summary>
                  <ul className="quizAbout__more">
                    {boards.map((l) => (
                      <li key={l.slug}>
                        <a href={localizedPath(landingPath(l), lang)} aria-label={text(landingKey(l, 'Heading'))}>
                          {regionLabel(id, l.region, { t: text, countryName: (code) => nameFromCode(code, lang) })}
                        </a>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          </section>
        );
      })}
      <section className="quizAbout__faq">
        <h3>{text('aboutFaqTitle')}</h3>
        {faq.map(({ q, a }) => (
          <details key={q}>
            <summary>{q}</summary>
            <p>{a}</p>
          </details>
        ))}
      </section>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, '\\u003c') }} />
    </QuizDialog>
  );
}

export function QuizIntro({ run, page, secret, onLogin, onPlay, leaving = false, onInsets }) {
  const { t: text } = useTranslation('common');
  const { mode, region, islands } = run;
  const label = (part) => text(page ? landingKey(page, part) : quizKey(mode, part));
  const { topButton, topDialog } = useQuizLeaderboard({ secret, onLogin, mode, region, islands, onPlay, busy: leaving, buttonLabel: text('quizTopTen') });
  return (
    <LandingIntro heading={label('Heading')} intro={label('Intro')} onPlay={onPlay} leaving={leaving} onInsets={onInsets}>
      <div className="quizLanding__links">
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
export function LandingIntro({ children, heading, intro, onPlay, leaving = false, poster = null, posterOut = false, onInsets }) {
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
      {poster && <img className={`quizLanding__poster${posterOut ? ' quizLanding__poster--out' : ''}`} src={poster.src} srcSet={poster.srcSet} sizes="calc(200vh + 600px)" alt="" fetchPriority="high" decoding="async" draggable={false} style={{ backgroundImage: `url(${poster.src})` }} />}
      <div className="quizLanding__wash" aria-hidden="true" />
      <div className="quizLanding__body" ref={bodyRef}>
        <h1 className="quizLanding__title">{heading}</h1>
        <p className="quizLanding__text">{intro}</p>
        <button type="button" className="quizLanding__play" onClick={onPlay} disabled={leaving} autoFocus>
          {text('quizPlay')}
          <IoPlay aria-hidden="true" />
        </button>
        {children}
      </div>
    </div>
  );
}
