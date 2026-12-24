// The popup's switches. Runs in the popup, on WorldGuessr tabs and in Google's
// frame. In the last two it lists the switched-off features on <html>, because
// street-view-frame.js runs in the page's world and cannot read chrome.storage.
const WG_FEATURES = ["topCompass", "northKey", "hideMotionButton"];

const readFeatures = () => chrome.storage.sync.get(Object.fromEntries(WG_FEATURES.map((name) => [name, true])));

if (location.protocol !== "chrome-extension:") {
  const apply = async () => {
    const on = await readFeatures();
    document.documentElement.setAttribute("data-wg-addons-off", WG_FEATURES.filter((name) => !on[name]).join(" "));
  };
  apply();
  chrome.storage.onChanged.addListener(apply);
}
