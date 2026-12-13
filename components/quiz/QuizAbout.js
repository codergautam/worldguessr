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
import { useRef, useState } from 'react';
import { IoClose, IoPlay } from 'react-icons/io5';
import { useTranslation } from '@/components/useTranslations';
import { QUIZ_IDS, QUIZ_PATHS, quizKey } from '../modes/quizClient';
import { QUIZ_LANDINGS, landingForBoard, landingPath, landingKey } from '../../shared/modes/landings.js';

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

export function QuizIntro({ mode, onPlay, leaving = false }) {
  const { t: text } = useTranslation('common');
  return <LandingIntro mode={mode} heading={text(quizKey(mode, 'Heading'))} intro={text(quizKey(mode, 'Intro'))} onPlay={onPlay} leaving={leaving} />;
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
export function LandingIntro({ page, mode = page?.mode, heading, intro, onPlay, leaving = false, poster = null, posterOut = false }) {
  const { t: text } = useTranslation('common');
  const cls = `quizLanding${poster ? ' quizLanding--poster' : ''}${leaving ? ' quizLanding--leaving' : ''}`;
  return (
    <div className={cls}>
      {poster && <img className={`quizLanding__poster${posterOut ? ' quizLanding__poster--out' : ''}`} src={poster.src} srcSet={poster.srcSet} sizes="calc(200vh + 600px)" alt="" fetchPriority="high" decoding="async" draggable={false} style={{ backgroundImage: `url(${poster.src})` }} />}
      <div className="quizLanding__wash" aria-hidden="true" />
      <div className="quizLanding__body">
        <h1 className="quizLanding__title wg_font">{heading}</h1>
        <p className="quizLanding__text">{intro}</p>
        <button type="button" className="quizLanding__play" onClick={onPlay} disabled={leaving} autoFocus>
          {text('quizPlay')}
          <IoPlay aria-hidden="true" />
        </button>
        {mode && <QuizInstructions mode={mode} page={page} />}
      </div>
    </div>
  );
}
