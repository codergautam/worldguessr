import { memo, useEffect } from "react";
import PlaywireAd, { propsEqual } from "./bannerAdPlaywire";
import { noteAdSlot } from "./utils/adArm";

function BannerAd(props) {
  useEffect(noteAdSlot, []);
  return <PlaywireAd {...props} />;
}

export default memo(BannerAd, propsEqual);
