import { memo, useEffect, useState } from "react";
import PlaywireAd, { propsEqual } from "./bannerAdPlaywire";
import InfolinksAd from "./bannerAdInfolinks";
import { getAdArm, noteAdSlot } from "./utils/adArm";

// The main site's banner slot: Playwire, or Infolinks for the US desktop
// split test (utils/adArm.js). Same props as PlaywireAd. The arm is read
// after mount because it lives in localStorage; both ads render nothing on
// the server anyway.
function BannerAd(props) {
  const [arm, setArm] = useState(null);
  useEffect(() => {
    noteAdSlot();
    setArm(getAdArm());
  }, []);
  if (arm === "infolinks") return <InfolinksAd {...props} />;
  if (arm === "playwire") return <PlaywireAd {...props} />;
  return null;
}

export default memo(BannerAd, propsEqual);
