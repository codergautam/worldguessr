import { useTranslation } from '@/components/useTranslations'
import { ribbonRank } from '../shared/profile/series';

// The ribbon's colour, by how high the rank is: gold, silver, bronze, then
// slate. The text is a dark shade of the ribbon's own colour, never black.
const RIBBONS = [
    { upTo: 100, top: '#ffe45c', bottom: '#f5b400', text: '#6b4700' },
    { upTo: 1000, top: '#f4f7f9', bottom: '#c3ccd4', text: '#44515c' },
    { upTo: 10000, top: '#e7a35c', bottom: '#bf6f26', text: '#4d2705' },
    { upTo: Infinity, top: '#73889c', bottom: '#54687b', text: '#eef3f7' },
];

// The global rank on a ribbon hanging from the card's top right corner.
export default function GlobalRank({ rank, team, label }) {
    const { t: text } = useTranslation("common");
    const ribbon = RIBBONS.find(step => rank <= step.upTo) || RIBBONS[RIBBONS.length - 1];
    const number = ribbonRank(rank);
    return (
        <div className="elo-ribbon">
            <div style={{ '--ribbon-top': ribbon.top, '--ribbon-bottom': ribbon.bottom, color: ribbon.text, '--characters': number.length + 1 }}>
                <div>
                    <span>{label || text('globalRank')}</span>
                    <strong key={team} className="elo-rise" title={'#' + rank.toLocaleString()}>#{number}</strong>
                </div>
            </div>
        </div>
    );
}
