'use strict';
// Shared UI helpers used by every feature screen: formatting, back button, uploads (Supabase signed URL), media nodes, payment sheet.
(function () {
  const { h, icon, toast } = TC;

  // ---------- shared video sound preference + single-active-video playback ----------
  const MEDIA_SOUND_KEY = 'topchat_media_sound_enabled';
  let mediaSoundEnabled = (() => { try { const v = localStorage.getItem(MEDIA_SOUND_KEY); return v == null ? true : v === '1'; } catch { return true; } })();
  let activeMediaVideo = null;
  const mediaVideoObservers = new Map();
  const mediaSoundListeners = new Set();
  TC.mediaSound = {
    get: () => mediaSoundEnabled,
    set: (enabled) => {
      mediaSoundEnabled = !!enabled;
      try { localStorage.setItem(MEDIA_SOUND_KEY, mediaSoundEnabled ? '1' : '0'); } catch {}
      if (activeMediaVideo && activeMediaVideo.isConnected) activeMediaVideo.muted = !mediaSoundEnabled;
      mediaSoundListeners.forEach((fn) => { try { fn(mediaSoundEnabled); } catch {} });
      document.querySelectorAll('.tc-media-sound-toggle,.rl-snd,.reel-snd').forEach((el) => { el.textContent = mediaSoundEnabled ? '🔊' : '🔇'; el.setAttribute('aria-label', mediaSoundEnabled ? 'Mute video' : 'Turn sound on'); });
      return mediaSoundEnabled;
    },
    subscribe: (fn) => { mediaSoundListeners.add(fn); return () => mediaSoundListeners.delete(fn); }
  };
  TC.watchVideo = (video, threshold = 0.55) => {
    if (!video) return () => {};
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.preload = 'auto';
    let observer;
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver((entries) => entries.forEach((entry) => {
        if (!video.isConnected) { observer.disconnect(); return; }
        if (entry.isIntersecting && entry.intersectionRatio >= threshold) {
          if (activeMediaVideo && activeMediaVideo !== video) activeMediaVideo.pause();
          activeMediaVideo = video;
          video.muted = !mediaSoundEnabled;
          const play = video.play();
          if (play && play.catch) play.catch(() => { /* Browser autoplay policy may require a user gesture. */ });
        } else {
          video.pause();
          if (activeMediaVideo === video) activeMediaVideo = null;
        }
      }), { threshold: [0, threshold, 1] });
      observer.observe(video);
    } else {
      video.muted = !mediaSoundEnabled;
    }
    const onSound = (enabled) => { if (video.isConnected) video.muted = !enabled; };
    mediaSoundListeners.add(onSound);
    return () => { observer && observer.disconnect(); mediaSoundListeners.delete(onSound); video.pause(); if (activeMediaVideo === video) activeMediaVideo = null; };
  };
  TC.stopWatchedVideo = () => { if (activeMediaVideo) activeMediaVideo.pause(); activeMediaVideo = null; };

  // ---------- formatting ----------
  TC.fmt = {
    num: (n) => Number(n || 0).toLocaleString('en-US'),
    rwf: (n) => 'RWF ' + Number(n || 0).toLocaleString('en-US'),
    compact: (n) => { n = Number(n || 0); return n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'K' : String(n); },
    date: (ts) => new Date(ts * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }),
    dt: (ts) => new Date(ts * 1000).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
    bytes: (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'),
  };

  // ---------- small back button ----------
  TC.back = (fallback = '/home', label = 'Back') => h('button', { class: 'backbtn', type: 'button', 'aria-label': label, onclick: () => (history.length > 1 ? history.back() : TC.nav(fallback)) }, icon('back'), h('span', {}, label));
  TC.pageHead = (title, opts = {}) => h('div', { class: 'pagehead' }, opts.back === false ? null : TC.back(opts.fallback), h('h2', {}, title), h('div', { class: 'grow' }), opts.right || null);

  // ---------- config (which integrations are on) ----------
  let cfgP = null;
  TC.config = () => (cfgP = cfgP || TC.api.get('/api/config').catch(() => ({ uploads: false, ai: false, payments: {}, marketplace: true, ads: true, monetization: { enabled: true } })));

  // ---------- file picking / compression / upload ----------
  TC.pickFile = (accept, multiple) => new Promise((res) => {
    const i = h('input', { type: 'file', accept, multiple: !!multiple, style: 'display:none' });
    i.onchange = () => { const f = [...i.files]; i.remove(); res(multiple ? f : f[0] || null); };
    i.addEventListener('cancel', () => { i.remove(); res(multiple ? [] : null); });
    document.body.append(i); i.click();
  });
  TC.compressImage = async (file, maxDim = 1600, quality = 0.82) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 200 * 1024) return file;
    try {
      const bmp = await createImageBitmap(file); const k = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
      const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
      cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
      const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', quality));
      if (blob && blob.size < file.size) return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
    } catch { /* fall back to the original file */ }
    return file;
  };
  const kindOf = (f) => (f.type.startsWith('image/') ? 'image' : f.type.startsWith('video/') ? 'video' : f.type.startsWith('audio/') ? 'audio' : 'file');
  TC.kindOf = kindOf;
  // Upload flow: ask server for a signed URL -> PUT straight to storage (with progress) -> server confirms the object exists.
  TC.upload = async (file, kind, onProgress) => {
    kind = kind || kindOf(file);
    if (kind === 'image') file = await TC.compressImage(file, kind === 'image' && file._maxDim || 1600);
    const sig = await TC.api.post('/api/uploads/sign', { kind, mime: file.type || 'application/octet-stream', size: file.size, name: file.name });
    await new Promise((res, rej) => {
      const x = new XMLHttpRequest(); x.open('PUT', sig.upload_url);
      for (const [k, v] of Object.entries(sig.headers || {})) x.setRequestHeader(k, v);
      x.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
      x.onload = () => (x.status >= 200 && x.status < 300 ? res() : rej(new Error('Upload failed (' + x.status + ').')));
      x.onerror = () => rej(new Error('Upload failed — check your connection.'));
      x.send(file);
    });
    const done = await TC.api.post(`/api/uploads/${sig.media_id}/confirm`);
    return { media_id: sig.media_id, url: (done.media && done.media.url) || done.url || sig.public_url, kind, name: file.name, size: file.size, mime: file.type };
  };
  // Small progress chip for uploads in flight.
  TC.progress = (label) => { const bar = h('i', { style: 'width:0%' }); const el = h('div', { class: 'uprog' }, h('span', {}, label || 'Uploading…'), h('div', { class: 'bar' }, bar)); return { el, set: (p) => (bar.style.width = Math.round(p * 100) + '%') }; };

  // ---------- media rendering ----------
  TC.mediaNode = (m, opts = {}) => {
    if (!m) return null;
    if (m.kind === 'video') {
      const v = h('video', { src: m.url, controls: opts.controls !== false, playsinline: true, preload: 'metadata', loop: !!opts.loop, muted: !!opts.muted, class: 'vid ' + (opts.cls || '') });
      if (opts.muted) v.muted = true; return v;
    }
    return h('img', { src: m.url, alt: opts.alt || '', loading: 'lazy', decoding: 'async', class: 'pic ' + (opts.cls || '') });
  };

  // ---------- Payment sheet: MTN MoMo, Airtel Money, PayPal, card, Flutterwave, bank transfer. Resolves true only when the SERVER confirms the payment. ----------
  TC.pay = ({ purpose, ref_id, amount_rwf, title }) => new Promise(async (resolve) => {
    const payAmt = () => h('div', { class: 'payamt' }, TC.fmt.rwf(amount_rwf), TC.cur && TC.cur.code() !== 'RWF' ? h('div', { class: 'muted small', style: 'font-weight:400' }, 'Settled as RWF ' + Number(amount_rwf).toLocaleString('en-US') + '. Your bank or mobile-money provider may show the charge in its own currency.') : null);
    let timer; let done = false; const body = h('div', {});
    const finish = (ok) => { if (done) return; done = true; clearInterval(timer); m.close(); resolve(ok); };
    const m = TC.modal(title || 'Choose how to pay', body); m.close = ((orig) => () => { orig(); clearInterval(timer); if (!done) { done = true; resolve(false); } })(m.close);
    let methods = [], fx = null; try { const r = await TC.api.get('/api/payment-methods'); methods = r.methods; fx = r.fx_rwf_per_usd; } catch (e) { body.append(h('p', { class: 'err' }, e.message)); return; }
    const usable = methods.filter((x) => x.configured); const err = h('div', { class: 'err', role: 'alert' });
    const ICON = { mtn: 'phone', airtel: 'phone', paypal: 'globe', stripe: 'card', flutterwave: 'globe', bank: 'bank' };
    function pick() {
      if (!usable.length) { body.replaceChildren(h('p', {}, 'No payment method is set up on this server yet, so payment cannot be taken. The administrator needs to add keys for at least one method (MTN MoMo, Airtel Money, PayPal, card, Flutterwave or bank details).'), h('button', { class: 'btn', onclick: () => m.close() }, 'Close')); return; }
      body.replaceChildren(payAmt(), h('p', { class: 'muted small', style: 'margin-top:0' }, 'Choose a payment method'),
        h('div', { class: 'paylist' }, usable.map((x) => h('button', { type: 'button', class: 'paymeth', onclick: () => open(x) }, h('b', {}, x.label), h('span', { class: 'muted small' }, x.kind === 'mobile' ? 'Approve on your phone' : x.kind === 'manual' ? 'Pay from your bank, confirmed by Tokpat' : (x.id === 'paypal' || x.id === 'stripe') && fx ? `Charged in USD (≈ $${(Math.ceil(amount_rwf / fx * 100) / 100).toFixed(2)})` : 'Secure hosted checkout')))),
        methods.some((x) => !x.configured) ? h('p', { class: 'muted small' }, 'Other methods appear here once the administrator connects them.') : null);
    }
    const back = () => h('button', { type: 'button', class: 'btn sm', onclick: () => { clearInterval(timer); err.textContent = ''; pick(); } }, '← Other methods');
    function open(x) { err.textContent = ''; if (x.kind === 'mobile') return mobile(x); if (x.kind === 'manual') return bank(); return redirect(x); }
    function mobile(x) {
      const phone = h('input', { class: 'input', type: 'tel', inputmode: 'tel', placeholder: '078 123 4567', autocomplete: 'tel', 'aria-label': 'Mobile money number' });
      const go = h('button', { class: 'btn primary', style: 'width:100%;margin-top:10px', onclick: async () => { err.textContent = ''; go.disabled = true; try { const r = await TC.api.post('/api/payments', { purpose, ref_id, provider: x.id, phone: phone.value }); waiting(r.payment.id, 'Check your phone and enter your PIN. This usually takes under a minute.'); } catch (e) { err.textContent = e.message; go.disabled = false; } } }, 'Pay ' + TC.fmt.rwf(amount_rwf));
      body.replaceChildren(back(), payAmt(), h('p', {}, h('b', {}, x.label)), h('div', { class: 'field' }, h('label', {}, 'Mobile money number'), phone), err, go, h('p', { class: 'muted small' }, 'You will get a prompt on your phone to approve with your PIN. Tokpat never sees your PIN. Your order or ad is only confirmed after the provider confirms the payment to our server.'));
    }
    function redirect(x) {
      const go = h('button', { class: 'btn primary', style: 'width:100%;margin-top:10px', onclick: async () => { err.textContent = ''; go.disabled = true; const w = window.open('about:blank', '_blank'); try { const r = await TC.api.post('/api/payments/start', { purpose, ref_id, provider: x.id }); const url = r.payment.ext_url; if (w && url) w.location.href = url; else if (url) location.href = url; waiting(r.payment.id, 'Finish the payment in the tab that opened. If nothing opened, allow pop-ups for this site and try again.', url); } catch (e) { if (w) w.close(); err.textContent = e.message; go.disabled = false; } } }, 'Continue to ' + x.label.split(' (')[0]);
      body.replaceChildren(back(), payAmt(), h('p', {}, h('b', {}, x.label)), (x.id === 'paypal' || x.id === 'stripe') && fx ? h('p', { class: 'muted small' }, `You will be charged about $${(Math.ceil(amount_rwf / fx * 100) / 100).toFixed(2)} USD (rate: ${fx} RWF per USD).`) : null, err, go, h('p', { class: 'muted small' }, 'You pay on the provider\'s secure page. Tokpat never sees your card or PayPal password. Your order or ad is only confirmed after our server verifies the payment with the provider.'));
    }
    async function bank() {
      let r; try { r = await TC.api.post('/api/payments/start', { purpose, ref_id, provider: 'bank' }); } catch (e) { body.replaceChildren(back(), h('p', { class: 'err' }, e.message)); return; }
      const b = r.bank; const id = r.payment.id; const ref = h('input', { class: 'input', placeholder: 'Your bank\'s transaction reference / receipt number', 'aria-label': 'Transfer reference', maxlength: 120 });
      const row = (k, v) => h('div', { class: 'bankrow' }, h('span', { class: 'muted small' }, k), h('b', {}, v), h('button', { class: 'btn sm', type: 'button', 'aria-label': 'Copy ' + k, onclick: async () => { try { await navigator.clipboard.writeText(String(v)); toast('Copied'); } catch { toast(String(v)); } } }, 'Copy'));
      const send = h('button', { class: 'btn primary', style: 'width:100%;margin-top:10px', onclick: async () => { err.textContent = ''; send.disabled = true; try { await TC.api.post(`/api/payments/${id}/proof`, { reference: ref.value }); body.replaceChildren(h('div', { class: 'center', style: 'padding:14px 0' }, h('h3', {}, 'Waiting for confirmation'), h('p', { class: 'muted' }, 'We received your transfer reference. Your order or ad is confirmed as soon as the money is seen in our bank account (usually within 1 business day). You can close this window.')), h('button', { class: 'btn', onclick: () => m.close() }, 'Close')); timer = setInterval(async () => { try { const s = await TC.api.get('/api/payments/' + id); if (s.payment.status === 'success') { toast('Payment confirmed ✓'); finish(true); } } catch { /* keep trying */ } }, 10000); } catch (e) { err.textContent = e.message; send.disabled = false; } } }, 'I have made the transfer');
      body.replaceChildren(back(), payAmt(), h('p', {}, h('b', {}, 'Bank transfer')), row('Bank', b.bank_name), row('Account name', b.account_name), row('Account number', b.account_number), b.swift ? row('SWIFT/BIC', b.swift) : null, b.branch ? row('Branch', b.branch) : null, row('Payment reference (put this in the transfer note)', b.reference), b.instructions ? h('p', { class: 'muted small' }, b.instructions) : null,
        h('div', { class: 'field', style: 'margin-top:10px' }, h('label', {}, 'After paying, enter your transfer reference'), ref), err, send);
    }
    function waiting(id, hint, url) {
      body.replaceChildren(h('div', { class: 'center', style: 'padding:18px 0' }, h('div', { class: 'spin' }), h('h3', {}, 'Waiting for confirmation…'), h('p', { class: 'muted small' }, hint), url ? h('a', { class: 'btn sm', href: url, target: '_blank', rel: 'noopener' }, 'Open payment page again') : null), h('button', { class: 'btn', onclick: () => m.close() }, 'Close (payment keeps checking)'));
      let n = 0;
      timer = setInterval(async () => {
        n++; if (n > 400) { clearInterval(timer); return; }
        try {
          const r = await TC.api.get('/api/payments/' + id);
          if (r.payment.status === 'success') { toast('Payment confirmed ✓'); finish(true); }
          else if (r.payment.status === 'failed' || r.payment.status === 'expired') { clearInterval(timer); body.replaceChildren(h('div', { class: 'center' }, h('h3', {}, 'Payment not completed'), h('p', { class: 'muted' }, r.payment.failure_reason || 'The payment was not completed.')), h('button', { class: 'btn primary', onclick: pick }, 'Try another way')); }
        } catch { /* keep polling through brief network failures */ }
      }, 3000);
    }
    pick();
  });

  // ---------- generic confirm sheet ----------
  TC.confirm = (title, text, label = 'Confirm', danger) => new Promise((res) => {
    const m = TC.modal(title, h('div', {}, h('p', {}, text), h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:12px' },
      h('button', { class: 'btn', onclick: () => { m.close(); res(false); } }, 'Cancel'), h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), onclick: () => { m.close(); res(true); } }, label))));
  });
  TC.stars = (n, max = 5) => h('span', { class: 'stars', 'aria-label': `${n} out of ${max} stars` }, Array.from({ length: max }, (_, i) => h('span', { class: i < Math.round(n) ? 'on' : '' }, '★')));
  // ---------- Show / hide password on EVERY password input (login, signup, admin, reset, change, delete-account…) ----------
  // The same <input> element is kept and only its `type` is switched, so the typed text, name and form handling are untouched.
  const EYE = '<path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/>';
  const EYE_OFF = '<path d="M17.94 17.94A10.9 10.9 0 0 1 12 19C5 19 1 12 1 12a18.7 18.7 0 0 1 5.06-5.94M9.9 4.24A10.7 10.7 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19M14.12 14.12a3 3 0 1 1-4.24-4.24"/><path d="M1 1l22 22"/>';
  const svg = (inner) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('class', 'i'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = inner; return s; };
  function enhancePassword(input) {
    if (input.dataset.pwEye || input.closest('.pwwrap')) return; input.dataset.pwEye = '1';
    const wrap = document.createElement('span'); wrap.className = 'pwwrap';
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'pweye'; btn.setAttribute('aria-label', 'Show password'); btn.setAttribute('aria-pressed', 'false'); btn.title = 'Show password';
    btn.append(svg(EYE));
    btn.addEventListener('click', () => {
      const show = input.type === 'password'; const s = input.selectionStart, e = input.selectionEnd; // keep the caret where it was
      input.type = show ? 'text' : 'password';
      btn.replaceChildren(svg(show ? EYE_OFF : EYE)); btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); btn.setAttribute('aria-pressed', String(show)); btn.title = show ? 'Hide password' : 'Show password';
      try { input.focus({ preventScroll: true }); input.setSelectionRange(s, e); } catch { /* not all types support selection */ }
    });
    input.replaceWith(wrap); wrap.append(input, btn);
    // Always return to hidden when the page navigates away or the field is detached/reset.
    input.form && input.form.addEventListener('reset', () => { input.type = 'password'; });
  }
  const scanPw = (root) => (root.querySelectorAll ? root.querySelectorAll('input[type=password]') : []).forEach(enhancePassword);
  new MutationObserver((muts) => { for (const m of muts) m.addedNodes.forEach((n) => { if (n.nodeType === 1) { if (n.matches && n.matches('input[type=password]')) enhancePassword(n); else scanPw(n); } }); }).observe(document.documentElement, { childList: true, subtree: true });
  scanPw(document);
})();
