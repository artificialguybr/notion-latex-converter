chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'convert-selection', title: 'Convert LaTeX Selection', contexts: ['selection'] });
  chrome.contextMenus.create({ id: 'convert-clipboard', title: 'Convert from Clipboard', contexts: ['editable'] });
  chrome.contextMenus.create({ id: 'undo', title: 'Undo Last Conversion', contexts: ['page'] });
  chrome.contextMenus.create({ type: 'separator', contexts: ['page'] });
  chrome.contextMenus.create({ id: 'toggle-auto', title: 'Toggle Auto-Convert', contexts: ['page'] });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.url?.includes('notion.so')) return;
  const send = a => chrome.tabs.sendMessage(tab.id, { action: a });
  switch (info.menuItemId) {
    case 'convert-selection': await send('convertSelection'); break;
    case 'convert-clipboard': await send('convertClipboard'); break;
    case 'undo': await send('undoLast'); break;
    case 'toggle-auto': {
      const s = await chrome.tabs.sendMessage(tab.id, { action: 'getStatus' });
      await chrome.tabs.sendMessage(tab.id, { action: 'updateSettings', settings: { autoPaste: !s.settings.autoPaste } });
      break;
    }
  }
});

chrome.commands.onCommand.addListener(async (cmd) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url?.includes('notion.so')) return;
  const send = a => chrome.tabs.sendMessage(tab.id, { action: a });
  if (cmd === 'convert-all') await send('convertAll');
  else if (cmd === 'undo') await send('undoLast');
  else if (cmd === 'toggle-auto') {
    const s = await send('getStatus');
    await chrome.tabs.sendMessage(tab.id, { action: 'updateSettings', settings: { autoPaste: !s.settings.autoPaste } });
  }
});
