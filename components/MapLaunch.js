import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import BannerText from './bannerText';

const MapLaunchContext = createContext(null);

// The first game render can read the outgoing page's name before its own
// location request completes. Keep the compass mounted across navigation.
export function useLaunchMapName() {
  return useContext(MapLaunchContext)?.mapName;
}

export function MapLaunchProvider({ children }) {
  const [launch, setLaunch] = useState(null);
  const cover = useRef(null);

  // If the animation is absent or cancelled, Play must still work.
  useEffect(() => {
    if (!launch?.onCovered) return;
    let active = true;
    const fade = cover.current.getAnimations?.()[0];
    const proceed = () => { if (active) launch.onCovered(); };
    Promise.resolve(fade?.finished).then(proceed, proceed);
    return () => { active = false; };
  }, [launch]);

  return (
    <MapLaunchContext.Provider value={{ setLaunch, mapName: launch?.mapName }}>
      {children}
      {launch && (
        <div className="map-launch" ref={cover}>
          <BannerText shown text={launch.label} />
        </div>
      )}
    </MapLaunchContext.Provider>
  );
}

export function MapLaunch({ label, mapName, onCovered }) {
  const { setLaunch } = useContext(MapLaunchContext);
  useLayoutEffect(() => {
    setLaunch({ label, mapName, onCovered });
    return () => setLaunch(null);
  }, [label, mapName, onCovered, setLaunch]);
  return null;
}
