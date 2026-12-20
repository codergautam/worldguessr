import Home from '@/components/home';
import { quizRoutes } from '@/lib/quizRoutes';
import { QUIZ_IDS } from '@/shared/modes/client.js';
import { landingScreen } from '@/shared/modes/landings.js';

export async function getStaticPaths() {
  const paths = quizRoutes.filter(({ lang }) => lang !== 'en')
    .map(({ lang, slug }) => ({ params: { lang, board: slug ? [slug] : [] } }));
  return { paths, fallback: false };
}

export async function getStaticProps({ params }) {
  const slug = params.board?.[0];
  const initialScreen = !slug ? 'quizzes' : QUIZ_IDS.includes(slug) ? slug : landingScreen(slug);
  return { props: { initialScreen } };
}

export default function LocalizedQuiz({ initialScreen }) {
  return <Home initialScreen={initialScreen} />;
}
