import { QUIZ_HEADER, QUIZ_MAPS, QUIZ_EMBED_HTML } from './embed.mjs';
import { writeFileSync } from 'fs';
const GATE = 'location.hostname==="localhost"&&Reflect.set(window,"__mfQuizMap"';
if (!QUIZ_EMBED_HTML.includes(GATE)) throw Error('gate not found');
const html = QUIZ_HEADER + QUIZ_MAPS.countries + QUIZ_EMBED_HTML.replace(GATE, 'Reflect.set(window,"__mfQuizMap"');
writeFileSync(new URL('./quiz.html', import.meta.url), html);
console.log('quiz.html', html.length, Object.keys(QUIZ_MAPS));
