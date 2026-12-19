// Countries quiz landing URL. Home seeds the singleplayer screen with the mode
// before first paint (same as /quizzes/shapes).
import Home from '@/components/home';

export default function CountriesPage() {
  return <Home initialScreen="countries" />;
}
