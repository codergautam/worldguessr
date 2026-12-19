// What a visitor who lands straight on a quiz URL (from a search, a link)
// reads, and what a crawler finds in the server's HTML: on /quizzes a section
// under the hub (QuizAbout), on /quizzes/countries, /quizzes/shapes ... the quiz's name, a short
// description and Play in the hub's own style, over the turning globe (QuizIntro). Neither shows when the player came from the
// home menu or the hub. No browser APIs: both render on the server.
//
// The words are strings by the quizKey convention, so a new mode only adds
// its text (test/modesCatalog.test.js): quiz<Id>Heading (the page's h1) and
// quiz<Id>Intro (what the quiz is, in a line or two).

import { asset } from '@/lib/basePath';
import { useLayoutEffect, useRef, useState } from 'react';
import { IoClose, IoPlay } from 'react-icons/io5';
import { useTranslation } from '@/components/useTranslations';
import { QUIZ_IDS, QUIZ_PATHS, quizKey } from '../modes/quizClient';
import { QUIZ_LANDINGS, landingForBoard, landingPath, landingKey } from '../../shared/modes/landings.js';
import useQuizLeaderboard from './useQuizLeaderboard';

// The landing planet's room: under the navbar, and this far above the title.
const LANDING_BAND = 56;
const LANDING_GAP = 16;

// The hub's questions: quizzesFaq<n>Q / quizzesFaq<n>A.
const FAQ = [1, 2, 3, 4];

export function QuizAbout() {
  const { t: text } = useTranslation('common');
  const faq = FAQ.map((n) => ({ q: text(`quizzesFaq${n}Q`), a: text(`quizzesFaq${n}A`) }));
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faq.map(({ q, a }) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
  };
  return (
    <section className="quizAbout">
      <h2 className="quizAbout__heading">{text('quizzesHeading')}</h2>
      <p className="quizAbout__intro">{text('quizzesIntro')}</p>
      <div className="quizAbout__modes">
        {QUIZ_IDS.map((id) => (
          <article key={id} className="quizAbout__mode">
            <h3><a href={QUIZ_PATHS[id]}>{text(quizKey(id, 'Heading'))}</a></h3>
            <p>{text(quizKey(id, 'Intro'))}</p>
            <ul className="quizAbout__more">
              {QUIZ_LANDINGS.filter((l) => l.mode === id).map((l) => (
                <li key={l.slug}><a href={landingPath(l)}>{text(landingKey(l, 'Heading'))}</a></li>
              ))}
            </ul>
          </article>
        ))}
      </div>
      <dl className="quizAbout__faq">
        {faq.map(({ q, a }) => (
          <div key={q}>
            <dt>{q}</dt>
            <dd>{a}</dd>
          </div>
        ))}
      </dl>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, '\\u003c') }} />
    </section>
  );
}

export function QuizIntro({ run, page, secret, onLogin, onPlay, leaving = false, onInsets }) {
  const { t: text } = useTranslation('common');
  const { mode, region, islands } = run;
  const label = (part) => text(page ? landingKey(page, part) : quizKey(mode, part));
  const { topButton, topDialog } = useQuizLeaderboard({ secret, onLogin, mode, region, islands, onPlay, busy: leaving });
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

function QuizInstructions({ mode, page }) {
  const { t: text } = useTranslation('common');
  const dialog = useRef(null);
  const [showExample, setShowExample] = useState(false);
  const example = page || QUIZ_LANDINGS.find((l) => l.mode === mode);
  return (
    <>
      <button className="quizInstructionsLink" type="button" aria-haspopup="dialog" onClick={() => { setShowExample(true); dialog.current.showModal(); }}>
        {text('howToPlay')}
      </button>
      <dialog ref={dialog} className="quizInstructions" aria-labelledby="quizInstructionsTitle"
        onClick={(e) => { if (e.target === e.currentTarget) dialog.current.close(); }}>
        <div>
          <button type="button" aria-label={text('close')} onClick={() => dialog.current.close()}><IoClose /></button>
          <h2 id="quizInstructionsTitle">{text('howToPlay')}</h2>
          <p>{text(quizKey(mode, 'HowTo'))}</p>
          {showExample && example && (
            <svg className="quizInstructions__example" viewBox="0 0 360 126" role="img" aria-label={text(landingKey(example, 'Tip'))}>
              <use href={asset('/modes/quiz-examples.svg') + '#' + example.key} />
            </svg>
          )}
          <p>{text(quizKey(mode, 'Scoring'))}</p>
          {page && <p className="quizInstructions__tip">{text(landingKey(page, 'Tip'))}</p>}
          <nav aria-labelledby="quizRelatedTitle">
            <h3 id="quizRelatedTitle">{text('moreQuizzes')}</h3>
            <ul className="quizAbout__more">
              {QUIZ_IDS.filter((id) => id !== mode).map((id) => {
                const related = page && landingForBoard(id, page.region);
                return (
                  <li key={id}>
                    <a href={related ? landingPath(related) : QUIZ_PATHS[id]}>
                      {text(related ? landingKey(related, 'Heading') : quizKey(id, 'Heading'))}
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>
        </div>
      </dialog>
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
