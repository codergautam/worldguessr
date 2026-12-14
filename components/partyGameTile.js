import NextImage from 'next/image';
import { asset } from '@/lib/basePath';
import CountryFlag from './utils/countryFlag';
import { partyMapCountry, partyMapImage } from '@/shared/game/partyMapImage';
import styles from '@/styles/partyLobby.module.css';

export default function PartyGameTile({ quiz, map, region }) {
  const country = !quiz && partyMapCountry(map);
  return (
    <span className={styles.gameTile} aria-hidden="true">
      {country ? (
        <CountryFlag countryCode={country} marginRight="0"
          style={{ width: 'auto', height: 'auto', maxWidth: '100%', maxHeight: '100%', borderRadius: 'var(--map-radius)' }} />
      ) : (
        <NextImage.default src={asset(partyMapImage(map, quiz?.id, region))} unoptimized width={68} height={52} alt="" draggable={false}
          className={styles.thumbnail} />
      )}
    </span>
  );
}
