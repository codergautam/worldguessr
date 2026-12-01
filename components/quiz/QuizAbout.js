// What a visitor who lands straight on a quiz URL (from a search, a link)
// reads, and what a crawler finds in the server's HTML: on /quizzes a section
// under the hub (QuizAbout), on /quizzes/countries, /quizzes/shapes ... the quiz's name, one
// line and Play in the hub's own style, over the turning globe (QuizIntro). Neither shows when the player came from the
// home menu or the hub. No browser APIs: both render on the server.
//
// The words are strings by the quizKey convention, so a new mode only adds
// its text (test/modesCatalog.test.js): quiz<Id>Heading (the page's h1) and
// quiz<Id>Intro (what the quiz is, in a line or two).

import { IoPlay } from 'react-icons/io5';
import { useTranslation } from '@/components/useTranslations';
import { QUIZ_IDS, QUIZ_PATHS, quizKey } from '../modes/quizClient';
import { QUIZ_LANDINGS, landingPath, landingKey } from '../../shared/modes/landings.js';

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
          </article>
        ))}
      </div>
      {/* Each quiz on one region has its own page. */}
      <ul className="quizAbout__more">
        {QUIZ_LANDINGS.map((l) => (
          <li key={l.slug}><a href={landingPath(l)}>{text(landingKey(l, 'Heading'))}</a></li>
        ))}
      </ul>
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
  return <LandingIntro heading={text(quizKey(mode, 'Heading'))} intro={text(quizKey(mode, 'Intro'))} onPlay={onPlay} leaving={leaving} />;
}

// The title screen itself: a name, one line and Play over whatever game is
// behind it. Also the Country Guesser page's (components/home.js).
// `poster`: a still of the game's first view ({ src, srcSet }) covering the
// live game; `posterOut` fades it into the live view once that has loaded.
export function LandingIntro({ heading, intro, onPlay, leaving = false, poster = null, posterOut = false }) {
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
      </div>
    </div>
  );
}
