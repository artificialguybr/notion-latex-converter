document.addEventListener('DOMContentLoaded', async () => {
  const statusDot = document.getElementById('statusDot');
  const statusText = document.getElementById('statusText');
  const autoToggle = document.getElementById('autoToggle');
  const convertAll = document.getElementById('convertAll');
  const convertClipboard = document.getElementById('convertClipboard');
  const undoBtn = document.getElementById('undoBtn');
  const hoverSetting = document.getElementById('hoverSetting');
  const toastSetting = document.getElementById('toastSetting');

  let settings = {};
  let tab = null;

  const getTab = async () => {
    const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
    return t;
  };

  const send = async (action, data = {}) => {
    if (!tab) tab = await getTab();
    if (!tab?.url?.includes('notion.so')) {
      updateStatus('Open Notion page', 'error');
      return null;
    }
    try {
      return await chrome.tabs.sendMessage(tab.id, { action, ...data });
    } catch {
      updateStatus('Not loaded', 'error');
      return null;
    }
  };

  const updateStatus = (text, type = 'default') => {
    statusText.textContent = text;
    statusDot.className = 'status-dot';
    if (type === 'processing') statusDot.classList.add('processing');
    if (type === 'error') statusDot.classList.add('error');
  };

  const setButtons = enabled => {
    convertAll.disabled = !enabled;
    convertClipboard.disabled = !enabled;
    undoBtn.disabled = !enabled;
  };

  const toggleUI = active => autoToggle.classList.toggle('active', active);

  const load = async () => {
    tab = await getTab();
    if (!tab?.url?.includes('notion.so')) {
      updateStatus('Not on Notion', 'error');
      setButtons(false);
      return;
    }
    const res = await send('getStatus');
    if (!res) return;
    settings = res.settings || {};
    toggleUI(settings.autoPaste);
    hoverSetting.value = String(settings.hover);
    toastSetting.value = String(settings.toasts);
    if (res.busy) {
      updateStatus('Converting...', 'processing');
      setButtons(false);
    } else {
      updateStatus(res.undoSize ? `${res.undoSize} undo available` : 'Ready');
    }
    undoBtn.disabled = res.undoSize === 0;
  };

  autoToggle.addEventListener('click', async () => {
    const v = !settings.autoPaste;
    await send('updateSettings', { settings: { autoPaste: v } });
    settings.autoPaste = v;
    toggleUI(v);
    updateStatus(v ? 'Auto-convert on' : 'Auto-convert off');
  });

  convertAll.addEventListener('click', async () => {
    setButtons(false);
    updateStatus('Converting...', 'processing');
    const r = await send('convertAll');
    setButtons(true);
    if (r) updateStatus(r.msg, r.ok ? 'default' : 'error');
    if (r?.ok) undoBtn.disabled = false;
  });

  convertClipboard.addEventListener('click', async () => {
    setButtons(false);
    updateStatus('Reading clipboard...', 'processing');
    const r = await send('convertClipboard');
    setButtons(true);
    if (r) updateStatus(r.msg, r.ok ? 'default' : 'error');
    if (r?.ok) undoBtn.disabled = false;
  });

  undoBtn.addEventListener('click', async () => {
    setButtons(false);
    updateStatus('Undoing...', 'processing');
    const r = await send('undoLast');
    setButtons(true);
    if (r) updateStatus(r.ok ? 'Undo done' : 'Nothing to undo', r.ok ? 'default' : 'error');
    if (!r?.ok) undoBtn.disabled = true;
  });

  const updateSetting = async (key, value) => {
    const v = value === 'true';
    await send('updateSettings', { settings: { [key]: v } });
    settings[key] = v;
  };

  hoverSetting.addEventListener('change', e => updateSetting('hover', e.target.value));
  toastSetting.addEventListener('change', e => updateSetting('toasts', e.target.value));

  await load();
});