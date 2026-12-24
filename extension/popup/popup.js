// Only WorldGuessr tabs run the page script; every other tab rejects.
async function worldGuessrOpen() {
  const tabs = await chrome.tabs.query({});
  const replies = await Promise.allSettled(tabs.map((tab) => chrome.tabs.sendMessage(tab.id, { type: "wg-status" })));
  return replies.some((reply) => reply.value?.connected);
}

worldGuessrOpen().then(async (open) => {
  if (!open) {
    await chrome.tabs.create({ url: "https://www.worldguessr.com" });
    window.close();
    return;
  }
  document.body.hidden = false;
});

const features = document.getElementById("features");
readFeatures().then((on) => {
  for (const name of WG_FEATURES) features.elements[name].checked = on[name];
});
features.addEventListener("change", ({ target }) => chrome.storage.sync.set({ [target.name]: target.checked }));
