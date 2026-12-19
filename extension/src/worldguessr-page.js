// Runs on WorldGuessr tabs. Marks the page so the site can show addon-only
// settings, and answers the popup so it can show "Connected".
document.documentElement.dataset.wgAddons = "1";

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "wg-status") sendResponse({ connected: true, host: location.host });
});
