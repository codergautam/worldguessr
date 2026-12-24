// The host of a WorldGuessr tab. Only those run the page script; every other
// tab rejects, and a sleeping one never answers.
const askTab = (tab) => Promise.race([
  chrome.tabs.sendMessage(tab.id, { type: "wg-status" }).then((reply) => reply?.host, () => undefined),
  new Promise((resolve) => setTimeout(resolve, 300)),
]);

async function goToWorldGuessr() {
  const tabs = await chrome.tabs.query({});
  const hosts = await Promise.all(tabs.map(askTab));
  const open = tabs.find((_, i) => /(^|\.)worldguessr\.com$/.test(hosts[i]));
  if (open) {
    await chrome.tabs.update(open.id, { active: true });
    await chrome.windows.update(open.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: "https://www.worldguessr.com" });
  }
  window.close();
}

const features = document.getElementById("features");
chrome.tabs.query({ active: true, currentWindow: true }).then(async ([tab]) => {
  if (!(await askTab(tab))) return goToWorldGuessr();
  // The switches start on; set the saved ones before the popup is seen.
  const on = await readFeatures();
  for (const name of WG_FEATURES) features.elements[name].checked = on[name];
  document.body.classList.remove("loading");
});

features.addEventListener("change", ({ target }) => chrome.storage.sync.set({ [target.name]: target.checked }));
