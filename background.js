chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((error) => console.error(error));

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.action !== "crop_selected" || !message.rect) return;

  const windowId = sender?.tab?.windowId;
  chrome.tabs.captureVisibleTab(windowId, { format: "png" }, (screenshotDataUrl) => {
    if (chrome.runtime.lastError || !screenshotDataUrl) {
      chrome.runtime.sendMessage({
        action: "crop_error",
        error: chrome.runtime.lastError?.message || "could not capture visible tab screenshot.",
      });
      return;
    }

    chrome.runtime.sendMessage({
      action: "crop_captured",
      screenshotDataUrl,
      rect: message.rect,
    });
  });
});
