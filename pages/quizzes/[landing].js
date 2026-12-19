// A quiz preset to one region on its own URL (/quizzes/europe-map-quiz ...):
// the list is shared/modes/landings.js. The mode pages beside this file
// (countries.js ...) take their own paths first.
import Home from '@/components/home';
import { QUIZ_LANDINGS, landingScreen } from '@/shared/modes/landings.js';

export default function QuizLandingPage({ slug }) {
  return <Home initialScreen={landingScreen(slug)} />;
}

export async function getStaticPaths() {
  return { paths: QUIZ_LANDINGS.map((l) => ({ params: { landing: l.slug } })), fallback: false };
}

export async function getStaticProps({ params }) {
  return { props: { slug: params.landing } };
}
