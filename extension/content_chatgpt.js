(function () {
  let lastHandledTs = 0;
  let queueRunning = false;

  function isAlive() {
    try { return Boolean(chrome && chrome.runtime && chrome.runtime.id); } catch (e) { return false; }
  }

  function showBridgeBadge(msg, isDone) {
    try {
      let el = document.getElementById('ssiro-bridge-toast');
      if (!el) {
        el = document.createElement('div');
        el.id = 'ssiro-bridge-toast';
        el.style.cssText = 'position:fixed;top:14px;right:14px;z-index:999999;padding:8px 14px;border-radius:10px;background:#0f172a;color:#34d399;border:1px solid #10b981;font:700 12px/1.3 sans-serif;box-shadow:0 8px 24px rgba(0,0,0,0.45);transition:opacity .3s;';
        document.body.appendChild(el);
      }
      el.textContent = msg;
      el.style.opacity = '1';
      if (isDone) setTimeout(() => { if (el) el.style.opacity = '0'; }, 4000);
    } catch (e) {}
  }

  function dataUrlToFile(dataUrl, idx) {
    try {
      const [meta, b64] = dataUrl.split(',');
      const mime = (meta.match(/data:(.*?);/) || [])[1] || 'image/jpeg';
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const ext = mime.includes('png') ? 'png' : 'jpg';
      return new File([arr], `ssiro_ref_${idx + 1}.${ext}`, { type: mime });
    } catch (e) { return null; }
  }

  function findChatGptEditor() {
    return (
      document.querySelector('#prompt-textarea') ||
      document.querySelector('div[contenteditable="true"].ProseMirror') ||
      document.querySelector('div[contenteditable="true"][role="textbox"]') ||
      document.querySelector('div[contenteditable="true"]')
    );
  }

  function insertTextProseMirror(editor, text) {
    if (!editor) return false;
    editor.focus();
    if (editor.tagName === 'TEXTAREA') {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) setter.call(editor, text);
      else editor.value = text;
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      editor.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    try {
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      editor.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
      if ((editor.innerText || '').trim().length >= Math.min(20, text.length)) {
        editor.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
        return true;
      }
    } catch (e) {}
    try {
      editor.focus();
      document.execCommand('selectAll', false, null);
      if (document.execCommand('insertText', false, text) && (editor.innerText || '').trim().length >= Math.min(20, text.length)) {
        editor.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
        return true;
      }
    } catch (e) {}
    try {
      editor.innerHTML = '';
      text.split('\n').forEach(line => {
        const p = document.createElement('p');
        p.textContent = line || '\u200B';
        editor.appendChild(p);
      });
      editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      editor.dispatchEvent(new Event('change', { bubbles: true }));
      return (editor.innerText || '').trim().length > 0;
    } catch (e) { return false; }
  }

  function attachFilesToChatGPT(editor, files) {
    if (!files || !files.length) return 0;
    const fileInput = document.querySelector('input[type="file"]');
    if (fileInput) {
      try {
        const dt = new DataTransfer();
        files.forEach(f => dt.items.add(f));
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event('input', { bubbles: true }));
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
        return files.length;
      } catch (e) {}
    }
    files.forEach((f, idx) => {
      setTimeout(() => {
        const ed = findChatGptEditor() || editor;
        if (!ed) return;
        const dt = new DataTransfer();
        dt.items.add(f);
        ed.focus();
        ed.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
      }, 200 + idx * 400);
    });
    return files.length;
  }

  function waitAndClickSend(prompt, attemptsLeft, onSent) {
    const ed = findChatGptEditor();
    if (ed && ((ed.value || ed.innerText || '').trim().length < Math.min(20, prompt.length))) {
      insertTextProseMirror(ed, prompt);
    }
    const sendBtn =
      document.querySelector('button[data-testid="send-button"]') ||
      document.querySelector('#composer-submit-button') ||
      document.querySelector('button[aria-label*="Send"]');
    if (sendBtn && !sendBtn.disabled && sendBtn.getAttribute('aria-disabled') !== 'true') {
      sendBtn.click();
      showBridgeBadge('✅ SSIRO: Prompt & Photos Sent!', true);
      if (onSent) onSent();
      return;
    }
    if (attemptsLeft > 0) {
      setTimeout(() => waitAndClickSend(prompt, attemptsLeft - 1, onSent), 500);
    } else {
      showBridgeBadge('⚠️ SSIRO: Ready — click Send manually!', true);
    }
  }

  function getGeneratedImages() {
    return Array.from(document.querySelectorAll('main img')).filter(im =>
      im.complete && (im.naturalWidth || 0) >= 256 && !im.closest('form') && !String(im.src || '').includes('avatar')
    );
  }

  async function captureImgToDataUrl(imgEl) {
    try {
      const c = document.createElement('canvas');
      const scale = Math.min(1, 1280 / Math.max(imgEl.naturalWidth || 1280, imgEl.naturalHeight || 720));
      c.width = Math.round((imgEl.naturalWidth || 1280) * scale);
      c.height = Math.round((imgEl.naturalHeight || 720) * scale);
      c.getContext('2d').drawImage(imgEl, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.88);
    } catch (e) {
      try {
        const resp = await fetch(imgEl.src);
        const blob = await resp.blob();
        return await new Promise((res) => {
          const r = new FileReader();
          r.onload = () => res(String(r.result || ''));
          r.readAsDataURL(blob);
        });
      } catch (err) { return ''; }
    }
  }

  function pushThumbToStudio(label, dataUrl) {
    if (!isAlive() || !dataUrl) return;
    chrome.storage.local.get(['ssiro_returned_thumbs'], (res) => {
      const arr = Array.isArray(res?.ssiro_returned_thumbs) ? res.ssiro_returned_thumbs : [];
      arr.push({ label, dataUrl, source: 'chatgpt', ts: Date.now() });
      chrome.storage.local.set({ ssiro_returned_thumbs: arr.slice(-6) });
    });
  }

  function injectReturnButtons() {
    getGeneratedImages().forEach((im) => {
      if (im.dataset.ssiroBtnBound) return;
      im.dataset.ssiroBtnBound = '1';
      const parent = im.parentElement;
      if (!parent) return;
      if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = '📥 Send to YT-SEO CTR';
      btn.style.cssText = 'position:absolute;bottom:10px;right:10px;z-index:9999;padding:6px 10px;border-radius:8px;background:#f59e0b;color:#0f172a;font:700 11px/1.2 sans-serif;border:none;cursor:pointer;box-shadow:0 4px 12px rgba(0,0,0,0.45);';
      btn.onclick = async (ev) => {
        ev.preventDefault(); ev.stopPropagation();
        btn.textContent = '⏳ Sending...';
        const dUrl = await captureImgToDataUrl(im);
        if (dUrl) {
          pushThumbToStudio('ChatGPT_Thumbnail.jpg', dUrl);
          btn.textContent = '✅ Sent to YT-SEO!';
        } else {
          btn.textContent = '⚠️ Save & Upload Manually';
        }
      };
      parent.appendChild(btn);
    });
  }

  function runBatchQueue(q) {
    if (queueRunning || !q || !Array.isArray(q.prompts) || q.index >= q.prompts.length) return;
    if (Date.now() - (q.ts || 0) > 600000) {
      chrome.storage.local.remove(['ssiro_chatgpt_queue']);
      return;
    }
    const editor = findChatGptEditor();
    if (!editor) { setTimeout(() => runBatchQueue(q), 800); return; }
    queueRunning = true;
    const item = q.prompts[q.index];
    const baseCount = getGeneratedImages().length;
    const files = (q.index === 0 && Array.isArray(q.images))
      ? q.images.map((d, i) => dataUrlToFile(d, i)).filter(Boolean)
      : [];

    showBridgeBadge(`⚡ SSIRO Batch ${q.index + 1}/${q.prompts.length} (${files.length} photos)...`, false);
    insertTextProseMirror(editor, item.text);
    attachFilesToChatGPT(editor, files);
    const sendDelay = files.length ? (files.length * 450 + 1200) : 600;
    setTimeout(() => {
      waitAndClickSend(item.text, 40, () => {
        let polls = 0;
        const iv = setInterval(async () => {
          polls += 1;
          const imgs = getGeneratedImages();
          if (imgs.length > baseCount) {
            clearInterval(iv);
            const newest = imgs[imgs.length - 1];
            setTimeout(async () => {
              const dUrl = await captureImgToDataUrl(newest);
              if (dUrl) pushThumbToStudio(`ChatGPT_${item.code || ('V' + (q.index + 1))}.jpg`, dUrl);
              const nextIdx = q.index + 1;
              queueRunning = false;
              if (nextIdx < q.prompts.length) {
                const updated = { ...q, index: nextIdx, ts: Date.now() };
                chrome.storage.local.set({ ssiro_chatgpt_queue: updated }, () => setTimeout(() => runBatchQueue(updated), 2200));
              } else {
                chrome.storage.local.remove(['ssiro_chatgpt_queue']);
              }
            }, 2500);
          } else if (polls >= 38) {
            clearInterval(iv);
            queueRunning = false;
            chrome.storage.local.remove(['ssiro_chatgpt_queue']);
          }
        }, 2500);
      });
    }, sendDelay);
  }

  function tryInsertAndSend(prompt, images, ts) {
    if (!prompt || !ts || ts <= lastHandledTs) return;
    if (Date.now() - ts > 120000) return;
    const editor = findChatGptEditor();
    if (!editor) { setTimeout(() => tryInsertAndSend(prompt, images, ts), 600); return; }
    lastHandledTs = ts;
    try { if (isAlive()) chrome.storage.local.remove(['ssiro_pending_prompt', 'ssiro_pending_images', 'ssiro_pending_ts']); } catch (e) {}
    const validFiles = Array.isArray(images) ? images.map((d, i) => dataUrlToFile(d, i)).filter(Boolean) : [];
    showBridgeBadge(`⚡ SSIRO: Inserting prompt & ${validFiles.length} photos...`, false);
    insertTextProseMirror(editor, prompt);
    attachFilesToChatGPT(editor, validFiles);
    const sendDelay = validFiles.length ? (validFiles.length * 450 + 1100) : 550;
    setTimeout(() => waitAndClickSend(prompt, 40), sendDelay);
  }

  function checkStorage() {
    if (!isAlive()) return;
    try {
      chrome.storage.local.get(['ssiro_pending_prompt', 'ssiro_pending_images', 'ssiro_pending_ts', 'ssiro_chatgpt_queue'], (res) => {
        if (!isAlive() || chrome.runtime.lastError) return;
        const pTs = Number(res?.ssiro_pending_ts || 0);
        const qTs = Number(res?.ssiro_chatgpt_queue?.ts || 0);
        if (res?.ssiro_pending_prompt && pTs >= qTs) {
          tryInsertAndSend(res.ssiro_pending_prompt, res.ssiro_pending_images || [], pTs);
        } else if (res?.ssiro_chatgpt_queue && !queueRunning) {
          runBatchQueue(res.ssiro_chatgpt_queue);
        }
      });
    } catch (e) {}
  }

  if (isAlive()) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.ssiro_chatgpt_queue && changes.ssiro_chatgpt_queue.newValue) { queueRunning = false; }
      if (area === 'local' && ((changes.ssiro_pending_prompt && changes.ssiro_pending_prompt.newValue) || (changes.ssiro_chatgpt_queue && changes.ssiro_chatgpt_queue.newValue))) {
        checkStorage();
      }
    });
  }

  setInterval(injectReturnButtons, 2500);
  window.addEventListener('focus', checkStorage);
  setTimeout(checkStorage, 900);
})();
