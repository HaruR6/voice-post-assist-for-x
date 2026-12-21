// 拡張アイコン（またはショートカット）が押されたら、今の画面の横にパネルを開き、押されたことを伝える。
// パネル側は、待機中なら録音を始め、録音中なら止める。
chrome.action.onClicked.addListener(async (tab) => {
  // open はクリック直後に呼ぶ必要があるので、先に何も待たない
  const opened = chrome.sidePanel.open({ windowId: tab.windowId });
  await opened;
  // 開いた直後はまだ読み込み中なので、受け取るまで送り直す
  for (let i = 0; i < 40; i++) {
    try {
      if (await chrome.runtime.sendMessage({ type: 'press', tabId: tab.id, windowId: tab.windowId })) return;
    } catch { /* まだ受け手がいない */ }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
});
