(function() {
  'use strict';
  if (window.__latexConverter) return;
  window.__latexConverter = true;

  const CONFIG = {
    DELAYS: { FOCUS: 60, TYPING: 30, DIALOG: 150, MATH_BLOCK: 200, POST_CONVERT: 400, HOVER: 200 },
    MAX_CONVERSIONS: 200,
    MAX_UNDO: 50,
    TOAST_DURATION: 3500
  };

  // LaTeX patterns: file has /\\\[ which JS sees as /\\\[ = matches \[
  const PATTERNS = {
    DOUBLE_DOLLAR: { regex: /\$\$([\s\S]*?)\$\$/g, type: 'block' },
    BRACKET_SQUARE: { regex: /\\\[([\s\S]*?)\\\]/g, type: 'block' },
    BEGIN_EQUATION: { regex: /\\begin\{equation\*?\}([\s\S]*?)\\end\{equation\*?\}/g, type: 'block' },
    BEGIN_ALIGN: { regex: /\\begin\{align\*?\}([\s\S]*?)\\end\{align\*?\}/g, type: 'block' },
    BEGIN_GATHER: { regex: /\\begin\{gather\*?\}([\s\S]*?)\\end\{gather\*?\}/g, type: 'block' },
    BEGIN_CASES: { regex: /\\begin\{cases\}([\s\S]*?)\\end\{cases\}/g, type: 'block' },
    BEGIN_ALIGNED: { regex: /\\begin\{aligned\}([\s\S]*?)\\end\{aligned\}/g, type: 'block' },
    PAREN_BACKSLASH: { regex: /\\\(([\s\S]*?)\\\)/g, type: 'inline' },
    SINGLE_DOLLAR: { regex: /\$([^\$\n]+?)\$/g, type: 'inline' },
    ORPHAN: { regex: /\/math\\([a-zA-Z_][\s\S]*?)(?=\n|$|\s{2,})/g, type: 'block' }
  };

  const state = {
    isConverting: false, count: 0, error: null, undoStack: [],
    settings: { autoPaste: true, toasts: true, hover: true, cleanup: 'auto' }
  };

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  const findEditable = el => {
    while (el && el !== document.body) {
      if (el.getAttribute?.('data-content-editable-leaf') === 'true' || el.isContentEditable) return el;
      el = el.parentElement;
    }
    return null;
  };

  const inMathBlock = el => !!el.closest('.notion-math-block, [data-testid="math-block"]');

  const loadSettings = async () => {
    try {
      const s = await chrome.storage.sync.get('settings');
      if (s.settings) Object.assign(state.settings, s.settings);
    } catch {}
  };

  const saveSettings = async () => {
    try { await chrome.storage.sync.set({ settings: state.settings }); } catch {}
  };

  const toast = (msg, type = 'info') => {
    if (!state.settings.toasts) return;
    document.getElementById('latex-toast')?.remove();
    const icons = { success: '✓', error: '✗', warning: '⚠', info: 'ℹ' };
    const t = document.createElement('div');
    t.id = 'latex-toast';
    t.className = `latex-toast latex-toast--${type}`;
    t.innerHTML = `<span class="latex-toast__icon">${icons[type]}</span><span class="latex-toast__msg">${msg}</span>`;
    document.body.appendChild(t);
    requestAnimationFrame(() => t.classList.add('visible'));
    setTimeout(() => { t.classList.remove('visible'); setTimeout(() => t.remove(), 300); }, CONFIG.TOAST_DURATION);
  };

  const captureUndo = () => {
    const blocks = document.querySelectorAll('[data-content-editable-leaf="true"]');
    const snaps = Array.from(blocks).filter(b => b.innerHTML.trim()).map(b => ({ ref: b, html: b.innerHTML }));
    state.undoStack.push({ time: Date.now(), snaps });
    if (state.undoStack.length > CONFIG.MAX_UNDO) state.undoStack.shift();
  };

  const undo = async () => {
    if (!state.undoStack.length) { toast('Nothing to undo', 'warning'); return { ok: false }; }
    for (const { ref, html } of state.undoStack.pop().snaps) if (ref?.isConnected) ref.innerHTML = html;
    toast('Undo successful', 'success');
    return { ok: true };
  };

  const findEquations = text => {
    const eqs = [];
    for (const [key, pat] of Object.entries(PATTERNS)) {
      if (key === 'ORPHAN') continue;
      const r = new RegExp(pat.regex.source, pat.regex.flags);
      let m;
      while ((m = r.exec(text))) {
        const s = m.index, e = s + m[0].length;
        if (!eqs.some(q => (s >= q.start && s < q.end) || (e > q.start && e <= q.end))) {
          eqs.push({ full: m[0], content: m[1].trim(), type: pat.type, format: key, start: s, end: e });
        }
      }
    }
    return eqs.sort((a, b) => a.start - b.start);
  };

  const hasLatex = text => findEquations(text).length > 0;

  const findFirst = () => {
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null, false);
    let n;
    while ((n = w.nextNode())) {
      if (inMathBlock(n.parentElement)) continue;
      const eqs = findEquations(n.textContent);
      if (eqs.length) return { node: n, eq: eqs[0] };
      const o = n.textContent.match(/\/math\\([a-zA-Z_][\s\S]*?)(?=\n|$)/);
      if (o) return { node: n, eq: { full: o[0], content: o[1].trim(), type: 'block', format: 'ORPHAN', start: o.index, end: o.index + o[0].length } };
    }
    return null;
  };

  const normalize = (content, format) => {
    if (format === 'BEGIN_EQUATION') return content.replace(/\\begin\{equation\*?\}\n?/g, '').replace(/\\end\{equation\*?\}\n?/g, '').trim();
    if (format === 'BEGIN_GATHER') return content.replace(/\\begin\{gather\*?\}\n?/g, '').replace(/\\end\{gather\*?\}\n?/g, '').trim();
    if (format === 'ORPHAN') return '\\' + content;
    return content.trim();
  };

  const injectCSS = () => {
    if (state.settings.cleanup === 'never') return null;
    const s = document.createElement('style');
    s.id = 'latex-cleanup';
    s.textContent = `[role="dialog"][data-testid*="math"],[data-testid="math-block-popover"],[data-testid="action-menu"],[class*="actionMenu"],[class*="MathBlock"] [role="dialog"]{opacity:0!important;transform:scale(0.001)!important;pointer-events:none!important}`;
    document.head.appendChild(s);
    return s;
  };

  const removeCSS = s => s?.parentNode?.removeChild(s);

  const select = (node, start, end) => {
    const r = document.createRange();
    r.setStart(node, start);
    r.setEnd(node, end);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    return r;
  };

  const type = async text => { document.execCommand('insertText', false, text); await sleep(CONFIG.DELAYS.TYPING); };
  const press = async key => {
    const code = key === 'Enter' ? 'Enter' : key === 'Escape' ? 'Escape' : `Key${key.toUpperCase()}`;
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true }));
    if (key === 'Enter' || key === 'Escape') document.activeElement.dispatchEvent(new KeyboardEvent('keyup', { key, code, bubbles: true, cancelable: true }));
    await sleep(CONFIG.DELAYS.TYPING);
  };

  const katexError = () => document.querySelector('div[role="alert"]')?.textContent?.includes('KaTeX') ? document.querySelector('div[role="alert"]').textContent.trim() : null;

  const convertBlock = async (node, eq) => {
    const ed = findEditable(node);
    if (!ed) return { ok: false, err: 'No editable' };
    const text = node.textContent, start = text.indexOf(eq.full), end = start + eq.full.length;
    if (start === -1) return { ok: false, err: 'Not found' };
    const content = normalize(eq.content, eq.format);
    ed.click(); await sleep(CONFIG.DELAYS.FOCUS); ed.focus(); await sleep(CONFIG.DELAYS.FOCUS);
    select(node, start, end); await sleep(CONFIG.DELAYS.TYPING);
    document.execCommand('delete', false); await sleep(CONFIG.DELAYS.TYPING);
    await type('/math'); await sleep(CONFIG.DELAYS.DIALOG);
    await press('Enter'); await sleep(CONFIG.DELAYS.MATH_BLOCK);
    await type(content); await sleep(CONFIG.DELAYS.TYPING);
    const err = katexError();
    if (err) { await press('Escape'); return { ok: false, err: `KaTeX: ${err.slice(0, 80)}` }; }
    await press('Escape'); await sleep(CONFIG.DELAYS.TYPING);
    return { ok: true };
  };

  const convertInline = async (node, eq) => {
    const ed = findEditable(node);
    if (!ed) return { ok: false, err: 'No editable' };
    const text = node.textContent, start = text.indexOf(eq.full), end = start + eq.full.length;
    if (start === -1) return { ok: false, err: 'Not found' };
    const content = normalize(eq.content, eq.format);
    ed.click(); await sleep(CONFIG.DELAYS.FOCUS); ed.focus(); await sleep(CONFIG.DELAYS.FOCUS);
    select(node, start, end); await sleep(CONFIG.DELAYS.TYPING);
    document.execCommand('insertText', false, `$$${content}$$`); await sleep(CONFIG.DELAYS.TYPING);
    await press('ArrowRight'); await sleep(CONFIG.DELAYS.TYPING);
    return { ok: true };
  };

  const convertAll = async () => {
    if (state.isConverting) return { ok: false, msg: 'Busy' };
    state.isConverting = true; state.count = 0; state.error = null;
    const errs = [];
    captureUndo();
    const css = injectCSS();
    try {
      for (let i = 0; i < CONFIG.MAX_CONVERSIONS; i++) {
        const f = findFirst();
        if (!f) break;
        const r = f.eq.type === 'block' ? await convertBlock(f.node, f.eq) : await convertInline(f.node, f.eq);
        if (r.ok) state.count++; else errs.push({ eq: f.eq.full.slice(0, 50), err: r.err });
        await sleep(CONFIG.DELAYS.POST_CONVERT);
      }
      removeCSS(css);
      if (!state.count && !errs.length) { toast('No LaTeX found', 'info'); return { ok: true, msg: 'None', count: 0 }; }
      if (errs.length) {
        state.error = errs.map(e => `"${e.eq}..." → ${e.err}`).join('; ');
        toast(`Converted ${state.count}, ${errs.length} errors`, 'warning');
        return { ok: true, msg: `Converted ${state.count}, ${errs.length} errors`, count: state.count, errs };
      }
      toast(`✨ Converted ${state.count} equation${state.count > 1 ? 's' : ''}`, 'success');
      return { ok: true, msg: `Converted ${state.count}`, count: state.count };
    } catch (e) {
      removeCSS(css);
      toast(`Error: ${e.message}`, 'error');
      return { ok: false, msg: e.message };
    } finally { state.isConverting = false; }
  };

  const convertClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return { ok: false, msg: 'Empty' };
      const eqs = findEquations(text);
      if (!eqs.length) { toast('No LaTeX in clipboard', 'warning'); return { ok: false, msg: 'None' }; }
      toast(`📋 Found ${eqs.length} equation${eqs.length > 1 ? 's' : ''}`, 'info');
      const active = document.activeElement;
      if (!active || !findEditable(active)) { toast('Click a text block first', 'warning'); return { ok: false, msg: 'No focus' }; }
      await type(text); await sleep(CONFIG.DELAYS.POST_CONVERT);
      return await convertAll();
    } catch (e) { toast(`Clipboard error: ${e.message}`, 'error'); return { ok: false, msg: e.message }; }
  };

  const setupAutoPaste = () => {
    document.addEventListener('paste', async e => {
      if (!state.settings.autoPaste) return;
      const text = e.clipboardData?.getData('text/plain');
      if (!text || !hasLatex(text)) return;
      await sleep(600);
      const eqs = findEquations(text);
      if (eqs.length) { toast(`🔄 Auto-converting ${eqs.length}...`, 'info'); await convertAll(); }
    }, true);
  };

  let hoverBtn = null, hoverTarget = null;
  const createHoverBtn = () => {
    const b = document.createElement('div');
    b.className = 'latex-hover-btn';
    b.textContent = '∑ Convert';
    b.onclick = async e => {
      e.stopPropagation(); e.preventDefault();
      b.remove(); hoverBtn = null;
      if (!hoverTarget) return;
      captureUndo();
      const eqs = findEquations(hoverTarget.textContent);
      if (!eqs.length) return;
      const r = eqs[0].type === 'block' ? await convertBlock(hoverTarget, eqs[0]) : await convertInline(hoverTarget, eqs[0]);
      toast(r.ok ? 'Converted' : `Error: ${r.err}`, r.ok ? 'success' : 'error');
    };
    return b;
  };

  const setupHover = () => {
    let timer = null;
    document.addEventListener('mouseover', e => {
      if (!state.settings.hover || state.isConverting) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const ed = findEditable(e.target);
        if (!ed) { hoverBtn?.remove(); hoverBtn = null; hoverTarget = null; return; }
        const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT, null, false);
        let n;
        while ((n = w.nextNode())) {
          if (hasLatex(n.textContent)) {
            const r = document.createRange(); r.selectNodeContents(n);
            const rect = r.getBoundingClientRect();
            if (rect.width > 0) {
              if (hoverBtn) hoverBtn.remove();
              hoverBtn = createHoverBtn(); hoverTarget = n;
              hoverBtn.style.top = `${rect.top + window.scrollY - 32}px`;
              hoverBtn.style.left = `${rect.left + window.scrollX}px`;
              document.body.appendChild(hoverBtn);
              return;
            }
          }
        }
        hoverBtn?.remove(); hoverBtn = null; hoverTarget = null;
      }, CONFIG.DELAYS.HOVER);
    });
    document.addEventListener('scroll', () => { hoverBtn?.remove(); hoverBtn = null; }, true);
    document.addEventListener('click', e => { if (hoverBtn && !hoverBtn.contains(e.target)) { hoverBtn.remove(); hoverBtn = null; } });
  };

  chrome.runtime.onMessage.addListener((req, sender, send) => {
    const handle = async () => {
      switch (req.action) {
        case 'convertAll': return await convertAll();
        case 'convertClipboard': return await convertClipboard();
        case 'convertSelection': return await convertAll();
        case 'undoLast': return await undo();
        case 'getStatus': return { ok: true, busy: state.isConverting, count: state.count, hasLatex: !!findFirst(), undoSize: state.undoStack.length, settings: state.settings, error: state.error };
        case 'updateSettings': Object.assign(state.settings, req.settings); await saveSettings(); toast('Settings saved', 'success'); return { ok: true, settings: state.settings };
        default: return { ok: false, msg: 'Unknown' };
      }
    };
    handle().then(send);
    return true;
  });

  const init = async () => {
    await loadSettings();
    setupAutoPaste();
    setupHover();
    console.log('[LaTeX to Notion] Ready');
  };

  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', init) : init();
})();
