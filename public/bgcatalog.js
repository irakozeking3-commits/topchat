/* Ready-made TopChat backgrounds (shared by browser and server so ids are validated from one list).
   Everything is generated locally (CSS + inline SVG) – no external images, nothing to download. */
(function (root) {
  const svg = (inner, w = 1600, h = 900) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}' preserveAspectRatio='xMidYMid slice'>${inner}</svg>`)}") center/cover no-repeat`;
  const lg = (id, a, b, ang = 90) => `<linearGradient id='${id}' gradientTransform='rotate(${ang})'><stop offset='0' stop-color='${a}'/><stop offset='1' stop-color='${b}'/></linearGradient>`;
  const mount = (c, pts) => `<path d='M0 900V${pts[0]}${pts.slice(1).map((y, i) => `L${Math.round((i + 1) * 1600 / (pts.length - 1))} ${y}`).join('')}V900Z' fill='${c}'/>`;
  const stars = (n, seed) => { let s = seed, o = ''; const r = () => (s = (s * 16807) % 2147483647) / 2147483647; for (let i = 0; i < n; i++) o += `<circle cx='${Math.round(r() * 1600)}' cy='${Math.round(r() * 600)}' r='${(r() * 1.8 + .4).toFixed(1)}' fill='#fff' opacity='${(r() * .7 + .3).toFixed(2)}'/>`; return o; };
  const scene = (sky1, sky2, sun, layers, extra = '') => svg(`<defs>${lg('s', sky1, sky2)}</defs><rect width='1600' height='900' fill='url(#s)'/>${sun}${extra}${layers}`);
  const sunC = (x, y, r, c) => `<circle cx='${x}' cy='${y}' r='${r}' fill='${c}' opacity='.92'/><circle cx='${x}' cy='${y}' r='${r * 2}' fill='${c}' opacity='.18'/>`;
  const mesh = (a, b, c, d) => `radial-gradient(900px 600px at 15% 20%,${a},transparent 65%),radial-gradient(800px 600px at 85% 15%,${b},transparent 60%),radial-gradient(900px 700px at 70% 90%,${c},transparent 65%),${d}`;
  const L = []; const add = (id, cat, name, css, extra = {}) => L.push({ id, cat, name, css, ...extra });

  // Landscapes
  add('mountain-dawn', 'Landscapes', 'Mountain dawn', scene('#1e1b4b', '#fb923c', sunC(1100, 560, 70, '#fde68a'), mount('#4c1d95', [640, 520, 600, 430, 580, 500, 620]) + mount('#2e1065', [720, 640, 700, 600, 720, 660, 740]) + mount('#12082e', [820, 780, 800, 760, 830, 800, 850])));
  add('sunset-sea', 'Landscapes', 'Sunset sea', scene('#7c2d12', '#f59e0b', sunC(800, 560, 90, '#fff7ed'), `<rect y='580' width='1600' height='320' fill='#0c4a6e'/>${[0, 1, 2, 3, 4, 5].map((i) => `<rect x='${700 - i * 18}' y='${600 + i * 38}' width='${200 + i * 36}' height='6' rx='3' fill='#fed7aa' opacity='${.7 - i * .1}'/>`).join('')}`));
  add('pine-forest', 'Landscapes', 'Pine forest', scene('#0f172a', '#14532d', sunC(1250, 220, 40, '#e2e8f0'), [0, 1, 2].map((l) => Array.from({ length: 14 }, (_, i) => { const x = i * 120 + l * 40, y = 760 + l * 40, s = 120 + l * 30; return `<path d='M${x} ${y}l${s / 2} -${s * 2}l${s / 2} ${s * 2}z' fill='${['#166534', '#14532d', '#052e16'][l]}'/>`; }).join('')).join('') + `<rect y='820' width='1600' height='80' fill='#022c22'/>`, stars(60, 7)));
  add('desert-dunes', 'Landscapes', 'Desert dunes', scene('#fdba74', '#fef3c7', sunC(400, 300, 60, '#fff'), `<path d='M0 700Q300 560 600 680T1200 640T1600 700V900H0Z' fill='#d97706'/><path d='M0 790Q400 680 800 780T1600 760V900H0Z' fill='#b45309'/>`));
  add('night-sky', 'Landscapes', 'Starry night', scene('#020617', '#1e1b4b', sunC(1300, 180, 36, '#f1f5f9'), mount('#0b1020', [780, 700, 760, 680, 770, 720, 790]), stars(160, 11)));
  add('city-lights', 'Landscapes', 'City skyline', scene('#0f172a', '#7c3aed', '', Array.from({ length: 26 }, (_, i) => { const hh = 160 + ((i * 97) % 340), x = i * 64; return `<rect x='${x}' y='${900 - hh}' width='54' height='${hh}' fill='#0b1120'/>${Array.from({ length: 6 }, (_, k) => `<rect x='${x + 8 + (k % 2) * 22}' y='${900 - hh + 14 + Math.floor(k / 2) * 30}' width='10' height='14' fill='#fde047' opacity='${(i + k) % 3 ? .75 : .15}'/>`).join('')}`; }).join(''), stars(60, 3)));
  add('tropical-island', 'Landscapes', 'Tropical island', scene('#38bdf8', '#e0f2fe', sunC(1250, 200, 60, '#fef08a'), `<rect y='640' width='1600' height='260' fill='#0891b2'/><ellipse cx='560' cy='650' rx='340' ry='60' fill='#fde68a'/><path d='M560 650v-220' stroke='#78350f' stroke-width='14'/><path d='M560 440q-90 -40 -150 20M560 440q90 -40 150 20M560 440q-40 -80 -110 -70M560 440q40 -80 110 -70' stroke='#16a34a' stroke-width='18' fill='none' stroke-linecap='round'/>`));
  add('snow-peaks', 'Landscapes', 'Snow peaks', scene('#bfdbfe', '#eff6ff', sunC(300, 220, 50, '#fff'), mount('#94a3b8', [620, 380, 560, 300, 540, 420, 600]) + mount('#e2e8f0', [760, 640, 720, 600, 740, 680, 780]) + mount('#f8fafc', [850, 810, 830, 800, 840, 820, 860]), ''), { light: true });

  // Abstract & gradients
  add('aurora', 'Abstract', 'Aurora', mesh('rgba(139,92,246,.5)', 'rgba(56,189,248,.4)', 'rgba(236,72,153,.3)', 'transparent'));
  add('sunset', 'Abstract', 'Sunset glow', mesh('rgba(253,29,29,.4)', 'rgba(252,176,69,.35)', 'rgba(131,58,180,.4)', 'transparent'));
  add('snap', 'Abstract', 'Lemon', mesh('rgba(255,252,0,.3)', 'rgba(255,170,0,.25)', 'rgba(255,255,255,.08)', 'transparent'));
  add('ocean', 'Abstract', 'Deep ocean', 'linear-gradient(160deg,rgba(14,116,144,.55),rgba(30,64,175,.4) 60%,transparent)');
  add('midnight', 'Abstract', 'Midnight', 'radial-gradient(800px 500px at 50% -10%,rgba(67,56,202,.5),transparent 70%)');
  add('rose', 'Abstract', 'Rose', mesh('rgba(244,63,94,.4)', 'rgba(251,113,133,.3)', 'rgba(168,85,247,.3)', 'transparent'));
  add('forest', 'Abstract', 'Forest glow', mesh('rgba(16,185,129,.4)', 'rgba(132,204,22,.25)', 'rgba(20,184,166,.3)', 'transparent'));
  add('geo-triangles', 'Abstract', 'Geometric', svg(`<defs>${lg('g', '#312e81', '#7c3aed', 45)}</defs><rect width='1600' height='900' fill='url(#g)'/>${Array.from({ length: 40 }, (_, i) => { const x = (i * 211) % 1700 - 50, y = (i * 137) % 950 - 50, s = 80 + (i * 29) % 160; return `<path d='M${x} ${y}l${s} 0l-${s / 2} ${s}z' fill='#fff' opacity='${(.03 + (i % 5) * .02).toFixed(2)}'/>`; }).join('')}`));
  add('bubbles', 'Abstract', 'Bubbles', svg(`<defs>${lg('g', '#0ea5e9', '#6366f1', 60)}</defs><rect width='1600' height='900' fill='url(#g)'/>${Array.from({ length: 36 }, (_, i) => `<circle cx='${(i * 263) % 1600}' cy='${(i * 181) % 900}' r='${20 + (i * 17) % 90}' fill='#fff' opacity='${(.04 + (i % 4) * .03).toFixed(2)}'/>`).join('')}`));
  add('waves', 'Abstract', 'Waves', svg(`<defs>${lg('g', '#0f172a', '#1d4ed8')}</defs><rect width='1600' height='900' fill='url(#g)'/>${[0, 1, 2, 3, 4].map((i) => `<path d='M0 ${450 + i * 70}Q400 ${380 + i * 70} 800 ${450 + i * 70}T1600 ${450 + i * 70}V900H0Z' fill='#38bdf8' opacity='${.1 + i * .05}'/>`).join('')}`));
  add('dots-grid', 'Abstract', 'Dot grid', 'radial-gradient(rgba(255,255,255,.16) 1.3px,transparent 1.6px) 0 0/26px 26px,linear-gradient(160deg,rgba(99,102,241,.25),transparent 60%)');

  // Dark / Light
  add('charcoal', 'Dark', 'Charcoal', 'linear-gradient(160deg,#27272a,#09090b)', { solid: true });
  add('navy', 'Dark', 'Navy', 'linear-gradient(160deg,#172554,#020617)', { solid: true });
  add('plum', 'Dark', 'Plum', 'linear-gradient(160deg,#4a044e,#0f0518)', { solid: true });
  add('moss', 'Dark', 'Moss', 'linear-gradient(160deg,#14532d,#021a0e)', { solid: true });
  add('paper', 'Light', 'Paper', 'linear-gradient(160deg,#fafaf9,#e7e5e4)', { solid: true, light: true });
  add('sky-light', 'Light', 'Sky', 'linear-gradient(160deg,#e0f2fe,#f8fafc)', { solid: true, light: true });
  add('blush', 'Light', 'Blush', 'linear-gradient(160deg,#ffe4e6,#fdf2f8)', { solid: true, light: true });
  add('mint', 'Light', 'Mint', 'linear-gradient(160deg,#d1fae5,#f0fdfa)', { solid: true, light: true });

  // Interactive / animated (move on their own or follow the pointer)
  add('live-aurora', 'Interactive', 'Moving aurora', 'linear-gradient(125deg,rgba(139,92,246,.55),rgba(56,189,248,.45),rgba(236,72,153,.45),rgba(16,185,129,.4)) 0 0/300% 300%', { anim: 'tcbg-shift 22s ease infinite' });
  add('live-sunset', 'Interactive', 'Drifting sunset', 'linear-gradient(125deg,rgba(253,29,29,.5),rgba(252,176,69,.45),rgba(131,58,180,.5)) 0 0/300% 300%', { anim: 'tcbg-shift 26s ease infinite' });
  add('live-ocean', 'Interactive', 'Ocean tide', 'linear-gradient(200deg,rgba(14,116,144,.6),rgba(30,64,175,.5),rgba(8,145,178,.5)) 0 0/300% 300%', { anim: 'tcbg-shift 30s ease-in-out infinite' });
  add('live-stars', 'Interactive', 'Twinkling stars', svg(`<rect width='1600' height='900' fill='#020617'/>${stars(220, 21)}`), { anim: 'tcbg-twinkle 6s ease-in-out infinite' });
  add('spotlight', 'Interactive', 'Pointer spotlight', 'radial-gradient(520px 520px at var(--mx,50%) var(--my,30%),rgba(139,92,246,.55),transparent 70%),radial-gradient(700px 500px at 90% 100%,rgba(56,189,248,.25),transparent 70%)', { pointer: true });
  add('neon-follow', 'Interactive', 'Neon glow', 'radial-gradient(420px 420px at var(--mx,30%) var(--my,40%),rgba(236,72,153,.5),transparent 70%),radial-gradient(520px 520px at calc(100% - var(--mx,30%)) calc(100% - var(--my,40%)),rgba(56,189,248,.4),transparent 70%)', { pointer: true });
  add('parallax-stars', 'Interactive', 'Parallax night', svg(`<defs>${lg('g', '#020617', '#312e81')}</defs><rect width='1600' height='900' fill='url(#g)'/>${stars(140, 5)}`), { pointer: true, parallax: true });

  // ---- Art collection (v1.2): every entry is translucent so it works over both light and dark themes; colours follow --tint / --tint2 (user-customisable) ----
  const T = 'var(--tint,#8b5cf6)', T2 = 'var(--tint2,#38bdf8)';
  const cm = (c, p) => `color-mix(in srgb,${c} ${p}%,transparent)`;
  const noise = (f, o) => svg(`<filter id='n'><feTurbulence type='fractalNoise' baseFrequency='${f}' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 .5 0 0 0 0 .5 0 0 0 0 .5 0 0 0 ${o} 0'/></filter><rect width='100%' height='100%' filter='url(#n)'/>`, 300, 300).replace('center/cover no-repeat', '0 0/300px 300px');
  add('flow-violet', 'Art', 'Flowing gradient', `radial-gradient(900px 600px at 20% 25%,${cm(T, 55)},transparent 65%),radial-gradient(800px 600px at 80% 70%,${cm(T2, 50)},transparent 65%),radial-gradient(700px 500px at 55% 10%,${cm('#ec4899', 30)},transparent 65%)`, { anim: 'tcbg-drift 24s ease-in-out infinite alternate', size: '140% 140%' });
  add('flow-sunrise', 'Art', 'Sunrise flow', `radial-gradient(900px 600px at 15% 90%,${cm('#f97316', 50)},transparent 65%),radial-gradient(800px 600px at 85% 20%,${cm('#ec4899', 40)},transparent 65%),radial-gradient(700px 500px at 50% 50%,${cm(T, 30)},transparent 70%)`, { anim: 'tcbg-drift 28s ease-in-out infinite alternate', size: '140% 140%' });
  add('light-waves', 'Art', 'Light waves', svg(`<defs><linearGradient id='w' x1='0' x2='1'><stop offset='0' stop-color='#8b5cf6' stop-opacity='0'/><stop offset='.5' stop-color='#38bdf8' stop-opacity='.55'/><stop offset='1' stop-color='#8b5cf6' stop-opacity='0'/></linearGradient></defs>${[0, 1, 2, 3, 4, 5, 6].map((i) => `<path d='M0 ${350 + i * 40}C300 ${250 + i * 40} 500 ${470 + i * 40} 800 ${350 + i * 40}S1300 ${250 + i * 40} 1600 ${380 + i * 40}' fill='none' stroke='url(#w)' stroke-width='${1.5 + (i % 3)}'/>`).join('')}`).replace('center/cover no-repeat', '0 0/1600px 900px repeat-x'), { anim: 'tcbg-slide 40s linear infinite' });
  add('aurora-borealis', 'Art', 'Aurora borealis', `linear-gradient(115deg,transparent 20%,${cm('#22c55e', 35)} 38%,${cm(T2, 35)} 55%,${cm(T, 35)} 70%,transparent 85%) 0 0/200% 200%,radial-gradient(900px 500px at 50% -10%,${cm('#22d3ee', 30)},transparent 70%)`, { anim: 'tcbg-shift 20s ease-in-out infinite' });
  add('glass-frost', 'Art', 'Frosted glass', `radial-gradient(420px 420px at 18% 30%,${cm(T, 45)},transparent 70%),radial-gradient(520px 520px at 78% 24%,${cm(T2, 40)},transparent 70%),radial-gradient(480px 480px at 60% 84%,${cm('#f472b6', 35)},transparent 70%),linear-gradient(135deg,rgba(255,255,255,.07),rgba(255,255,255,0))`);
  add('soft-spheres', 'Art', 'Soft 3D spheres', `radial-gradient(circle at 30% 30%,rgba(255,255,255,.35) 0,${cm(T, 55)} 12%,transparent 13.5%) 12% 22%/340px 340px no-repeat,radial-gradient(circle at 30% 30%,rgba(255,255,255,.3) 0,${cm(T2, 55)} 14%,transparent 15.5%) 82% 30%/260px 260px no-repeat,radial-gradient(circle at 30% 30%,rgba(255,255,255,.3) 0,${cm('#ec4899', 50)} 14%,transparent 15.5%) 60% 90%/420px 420px no-repeat`, { anim: 'tcbg-float 18s ease-in-out infinite alternate' });
  add('digital-art', 'Art', 'Digital art', `repeating-linear-gradient(90deg,${cm(T2, 14)} 0 1px,transparent 1px 36px),repeating-linear-gradient(0deg,${cm(T, 14)} 0 1px,transparent 1px 36px),radial-gradient(700px 500px at 80% 10%,${cm(T, 35)},transparent 70%)`);
  add('neon-grid', 'Art', 'Neon grid', `linear-gradient(transparent 60%,${cm(T, 35)}),repeating-linear-gradient(90deg,${cm(T2, 35)} 0 1px,transparent 1px 60px) 0 100%/100% 45% no-repeat,repeating-linear-gradient(0deg,${cm(T2, 35)} 0 1px,transparent 1px 40px) 0 100%/100% 45% no-repeat`);
  add('hud-rings', 'Art', 'Futuristic rings', `radial-gradient(circle at 80% 20%,transparent 0 120px,${cm(T2, 40)} 121px 123px,transparent 124px 190px,${cm(T, 35)} 191px 193px,transparent 194px 280px,${cm(T2, 25)} 281px 283px,transparent 284px),radial-gradient(circle at 12% 88%,transparent 0 80px,${cm(T, 40)} 81px 83px,transparent 84px 150px,${cm(T2, 30)} 151px 153px,transparent 154px)`);
  add('particles-soft', 'Art', 'Soft particles', `radial-gradient(circle,${cm(T2, 70)} 0 1.5px,transparent 2.5px) 0 0/90px 90px,radial-gradient(circle,${cm(T, 60)} 0 2px,transparent 3px) 30px 45px/130px 130px,radial-gradient(circle,rgba(255,255,255,.5) 0 1px,transparent 2px) 60px 15px/70px 70px`, { anim: 'tcbg-rise 60s linear infinite' });
  add('fireflies', 'Art', 'Fireflies', `radial-gradient(circle,#fde047 0 2px,transparent 4px) 0 0/160px 160px,radial-gradient(circle,#a3e635 0 1.5px,transparent 3px) 70px 90px/210px 210px,radial-gradient(700px 400px at 50% 110%,${cm('#16a34a', 30)},transparent 70%)`, { anim: 'tcbg-rise 80s linear infinite' });
  add('hex-grid', 'Patterns', 'Hex grid', svg(`<path d='M28 0l28 16v32L28 64 0 48V16z' fill='none' stroke='currentColor' stroke-opacity='.18'/>`, 56, 64).replace(/stroke='currentColor'/, "stroke='%238b5cf6'").replace('center/cover no-repeat', '0 0/56px 64px repeat'));
  add('iso-cubes', 'Patterns', 'Isometric cubes', svg(`<path d='M30 0l30 17v34L30 68 0 51V17z' fill='none' stroke='#38bdf8' stroke-opacity='.22'/><path d='M30 34L0 17M30 34l30-17M30 34v34' stroke='#38bdf8' stroke-opacity='.22' fill='none'/>`, 60, 68).replace('center/cover no-repeat', '0 0/60px 68px repeat'));
  add('low-poly', 'Patterns', 'Low-poly', svg(`<defs>${lg('g', '#6d28d9', '#0ea5e9', 30)}</defs><rect width='1600' height='900' fill='url(#g)' opacity='.5'/>${Array.from({ length: 60 }, (_, i) => { const x = (i % 10) * 180 - 40, y = Math.floor(i / 10) * 170 - 30, o = ((i * 37) % 9) / 40; return `<path d='M${x} ${y}l180 ${(i * 13) % 60}l-90 170z' fill='#fff' opacity='${o.toFixed(2)}'/><path d='M${x + 180} ${y}l0 170l-90 0z' fill='#000' opacity='${(o / 2).toFixed(2)}'/>`; }).join('')}`));
  add('circuit', 'Patterns', 'Circuit board', svg(`<g fill='none' stroke='#38bdf8' stroke-opacity='.3' stroke-width='1.5'><path d='M10 10h40v30h30M10 70h20v-20M90 90v-30h-30'/><circle cx='80' cy='40' r='3'/><circle cx='10' cy='10' r='3'/><circle cx='30' cy='50' r='3'/></g>`, 100, 100).replace('center/cover no-repeat', '0 0/100px 100px repeat'));
  add('scanlines', 'Patterns', 'Retro scanlines', `repeating-linear-gradient(0deg,${cm(T, 12)} 0 1px,transparent 1px 4px),radial-gradient(800px 500px at 50% 0,${cm(T2, 25)},transparent 70%)`);
  add('paper-grain', 'Patterns', 'Paper grain', noise(0.8, 0.5), {});
  add('linen', 'Patterns', 'Linen', `repeating-linear-gradient(0deg,rgba(128,128,128,.10) 0 1px,transparent 1px 3px),repeating-linear-gradient(90deg,rgba(128,128,128,.10) 0 1px,transparent 1px 3px)`);
  add('brushed-metal', 'Patterns', 'Brushed metal', `repeating-linear-gradient(90deg,rgba(255,255,255,.06) 0 1px,rgba(0,0,0,.06) 1px 2px,transparent 2px 5px),linear-gradient(135deg,rgba(148,163,184,.25),transparent 60%)`);
  add('terrazzo', 'Patterns', 'Terrazzo', `radial-gradient(circle,${cm('#f472b6', 45)} 0 6px,transparent 7px) 20px 30px/140px 120px,radial-gradient(circle,${cm('#38bdf8', 45)} 0 4px,transparent 5px) 90px 80px/110px 140px,radial-gradient(circle,${cm('#fbbf24', 45)} 0 5px,transparent 6px) 60px 10px/170px 100px`);
  add('colour-cycle', 'Art', 'Colour cycle', `linear-gradient(120deg,${cm('#8b5cf6', 45)},${cm('#38bdf8', 45)},${cm('#22c55e', 40)},${cm('#f59e0b', 45)},${cm('#ec4899', 45)},${cm('#8b5cf6', 45)}) 0 0/400% 400%`, { anim: 'tcbg-shift 40s ease infinite' });
  add('tint-glow', 'Art', 'Your colour glow', `radial-gradient(900px 600px at 30% 10%,${cm(T, 55)},transparent 65%),radial-gradient(800px 600px at 80% 90%,${cm(T2, 40)},transparent 65%)`);

  const CATS = ['Art', 'Landscapes', 'Patterns', 'Abstract', 'Interactive', 'Dark', 'Light'];
  const api = { list: L, cats: CATS, ids: L.map((x) => x.id), get: (id) => L.find((x) => x.id === id) };
  if (typeof document !== 'undefined') {
    const st = document.createElement('style'); st.id = 'tc-bg-catalog';
    st.textContent = L.map((x) => { const scrim = x.cat === 'Landscapes' || x.parallax ? 'linear-gradient(var(--bg-scrim,rgba(8,9,13,.4)),var(--bg-scrim,rgba(8,9,13,.4))),' : ''; return `:root[data-bg="${x.id}"] body::before{background:${scrim}${x.css};${x.anim ? 'animation:' + x.anim + ';' : ''}opacity:${x.cat === 'Landscapes' || x.solid || x.parallax ? 1 : ''}}`; }).join('\n');
    document.head.appendChild(st);
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.TC_BG = api;
})(typeof window !== 'undefined' ? window : globalThis);
