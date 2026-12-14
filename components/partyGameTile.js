import NextImage from 'next/image';
import { asset } from '@/lib/basePath';
import { partyMapImage } from '@/shared/game/partyMapImage';
import { hubView } from './quiz/hubPreviews';
import styles from '@/styles/partyLobby.module.css';

export default function PartyGameTile({ quiz, map }) {
  if (quiz) {
    const Tile = hubView(quiz).Tile;
    return <span className={`quizzesPage__tile ${styles.gameTile}`} aria-hidden="true"><Tile mode={quiz.id} /></span>;
  }
  return (
    <span className={styles.gameTile} aria-hidden="true">
      <NextImage.default src={asset(partyMapImage(map))} unoptimized width={68} height={52} alt="" draggable={false}
        className={map === 'all' ? styles.globe : styles.street} />
    </span>
  );
}
