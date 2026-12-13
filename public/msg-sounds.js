'use strict';
// Optional chat sounds, synthesised with WebAudio (no audio files): a "whoosh" when a message is sent, a soft two-note
// chime when one arrives, and a short tick for every typed letter. All three are off until the person switches them on in Settings.
(function () {
  const { TC } = window; let ctx = null; let lastKey = 0;
  const pref = (k) => { try { return !!(TC.state && TC.state.me && TC.state.me.prefs && TC.state.me.prefs[k]); } catch { return false; } };
  const ac = () => { try { ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === 'suspended') ctx.resume().catch(() => {}); return ctx; } catch { return null; } };
  const tone = (c, { f0, f1, t0 = 0, dur = 0.12, type = 'sine', vol = 0.06 }) => {
    const o = c.createOscillator(); const g = c.createGain(); const t = c.currentTime + t0;
    o.type = type; o.frequency.setValueAtTime(f0, t); if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + dur + 0.02);
  };
  const play = (key, fn) => { if (!pref(key) || document.body.classList.contains('tc-calling')) return; const c = ac(); if (c) { try { fn(c); } catch { /* ignore */ } } };
  TC.msgSound = {
    sent: () => play('sound_sent', (c) => tone(c, { f0: 500, f1: 1500, dur: 0.16, vol: 0.05 })),
    received: () => play('sound_received', (c) => { tone(c, { f0: 880, dur: 0.14, vol: 0.06 }); tone(c, { f0: 1320, t0: 0.12, dur: 0.2, vol: 0.06 }); }),
    // one tick per letter (not for delete / paste), limited to ~25 per second so fast typists do not stack sounds
    key: (ev) => { if (ev && ev.inputType && !/^insert(Text|CompositionText)$/.test(ev.inputType)) return; const n = Date.now(); if (n - lastKey < 40) return; lastKey = n; play('sound_typing', (c) => tone(c, { f0: 1800, f1: 700, dur: 0.045, type: 'square', vol: 0.025 })); },
  };
})();
