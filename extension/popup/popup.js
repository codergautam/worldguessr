const status = document.getElementById("status");
const statusText = document.getElementById("status-text");
const detail = document.getElementById("detail");
const openButton = document.getElementById("open");

function show(connected) {
  status.dataset.state = connected ? "connected" : "disconnected";
  statusText.textContent = connected ? "Active" : "Not connected";
  detail.textContent = connected
    ? "You’re all set. Enjoy WorldGuessr!"
    : "Open WorldGuessr to use the extension. If it’s already open, reload the tab.";
  openButton.hidden = connected;
}

chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
  if (!tab?.id) return show(false);
  // Only WorldGuessr tabs run the page script; elsewhere this rejects.
  chrome.tabs.sendMessage(tab.id, { type: "wg-status" })
    .then((reply) => show(!!reply?.connected))
    .catch(() => show(false));
});
