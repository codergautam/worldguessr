import { createContext, useContext, useLayoutEffect, useState } from 'react';
import BannerText from './bannerText';

const MapLaunchContext = createContext(null);

// The map page and the first round share one animated image across navigation.
export function MapLaunchProvider({ children }) {
  const [label, setLabel] = useState(null);
  return (
    <MapLaunchContext.Provider value={setLabel}>
      {children}
      {label && <div className="map-launch"><BannerText shown text={label} /></div>}
    </MapLaunchContext.Provider>
  );
}

export function MapLaunch({ label }) {
  const setLabel = useContext(MapLaunchContext);
  useLayoutEffect(() => {
    setLabel(label);
    return () => setLabel(null);
  }, [label, setLabel]);
  return null;
}
