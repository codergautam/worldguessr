// Only WorldGuessr tabs run the page script; every other tab rejects.
async function worldGuessrOpen() {
  const tabs = await chrome.tabs.query({});
  const replies = await Promise.allSettled(tabs.map((tab) => chrome.tabs.sendMessage(tab.id, { type: "wg-status" })));
  return replies.some((reply) => reply.value?.connected);
}

const features = document.getElementById("features");
worldGuessrOpen().then(async (open) => {
  if (!open) {
    await chrome.tabs.create({ url: "https://www.worldguessr.com" });
    window.close();
    return;
  }
  // The switches start on; set the saved ones before the popup is seen.
  const on = await readFeatures();
  for (const name of WG_FEATURES) features.elements[name].checked = on[name];
  document.body.hidden = false;
});

features.addEventListener("change", ({ target }) => chrome.storage.sync.set({ [target.name]: target.checked }));
