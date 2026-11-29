(() => {
  document.getElementById('yr').textContent = new Date().getFullYear();

  const svg = document.getElementById('grid');
  const hero = svg.parentElement;
  const callout = document.getElementById('callout');
  const NS = 'http://www.w3.org/2000/svg';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const COLORS = { coral: '#E5554F', amber: '#F0A830', blue: '#5B86DD', clear: '#3FB68B' };
  const SCENES = [
    { c: 'coral', tag: 'Delivery risk', when: "Tomorrow's run, Andheri West DC",
      title: 'High risk of a failed first attempt',
      body: 'Tower B: 3 of the last 5 first attempts failed. The customer usually picks up after 6 pm.',
      act: 'Move to the evening slot' },
    { c: 'blue', tag: 'GeoSutraa', when: 'New order, Powai',
      title: 'The map pin is 1.2 km off',
      body: 'Riders have delivered to this building 14 times, always at the same gate, not where the map points.',
      act: 'Use the learned pin' },
    { c: 'amber', tag: 'GeoSaarthi', when: 'Live, 12:05 pm',
      title: 'Rider stopped 18 min, no drop nearby',
      body: 'No parcel scanned since 11:47. A normal stop on this beat is under 4 minutes.',
      act: 'Call the rider' },
    { c: 'coral', tag: 'Anomalies', when: "Yesterday's top issue",
      title: '42 "customer not home" in 10 minutes',
      body: 'Same rider, same street, no calls placed. Likely marked without visiting.',
      act: 'Review it and add a prevent rule' },
    { c: 'amber', tag: 'COD risk', when: 'Allocation, 7:30 am',
      title: '₹14,800 cash parcel, limit reached',
      body: 'This partner already carries ₹22,000 in cash today, above their trust level.',
      act: 'Give it to a rider with cash room' },
    { c: 'clear', tag: 'Catchment', when: 'Weekly review',
      title: 'This street is closer to Goregaon DC',
      body: 'Moving these 6 hexes saves about 9 km per rider each day.',
      act: 'Preview the new boundary' }
  ];
  const LOOP = 4;

  let cells = [], r = 30, h = 0, W = 0, H = 0, mobile = false, cx0 = 0, cy0 = 0;
  let layer, route, rider, ring, sceneIdx = 0, timer = null, raf = null, paused = false, lastTarget = null;
  let rnd = seed(7);

  function seed(s) { return () => (s = (s * 16807) % 2147483647) / 2147483647; }
  function el(name, attrs) { const e = document.createElementNS(NS, name); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; }
  function rgba(hex, a) { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }

  function build() {
    clearTimeout(timer); cancelAnimationFrame(raf);
    svg.innerHTML = '';
    callout.classList.remove('show');
    W = hero.clientWidth; H = hero.clientHeight;
    mobile = W < 960;
    r = mobile ? 22 : 30;
    h = Math.sqrt(3) * r;
    const dx = r * 1.5;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    cx0 = mobile ? W * 0.5 : W * 0.68;
    cy0 = mobile ? H * 0.78 : H * 0.48;
    const maxD = mobile ? Math.max(W, 380) * 0.75 : Math.min(W, 1100) * 0.5;
    const g = el('g', {});
    svg.appendChild(g);
    cells = [];
    const init = seed(42);
    for (let c = -1; c * dx < W + 2 * r; c++) {
      for (let row = -1; row * h < H + h; row++) {
        const x = c * dx, y = row * h + (c % 2 ? h / 2 : 0);
        const d = Math.hypot(x - cx0, (y - cy0) * 1.25);
        if (d > maxD) continue;
        const pts = [0, 1, 2, 3, 4, 5].map(i => {
          const a = Math.PI / 3 * i;
          return `${(x + (r - 1.5) * Math.cos(a)).toFixed(1)},${(y + (r - 1.5) * Math.sin(a)).toFixed(1)}`;
        }).join(' ');
        const edge = 1 - d / maxD;
        const base = `rgba(91,134,221,${(0.05 + edge * 0.16 * init()).toFixed(3)})`;
        const p = el('polygon', { points: pts, fill: base, stroke: `rgba(174,189,227,${(0.08 + edge * 0.18).toFixed(3)})`, 'stroke-width': 1 });
        p.style.transition = 'fill .7s ease, opacity .5s ease';
        if (!reduce) p.style.opacity = 0;
        g.appendChild(p);
        const cell = { p, x, y, d, edge, base };
        p.addEventListener('click', () => { sceneIdx = (sceneIdx + 1) % SCENES.length; play(cell, true); });
        cells.push(cell);
      }
    }
    if (!cells.length) return;
    cells.forEach(c => c.nb = cells.filter(o => o !== c && Math.hypot(o.x - c.x, o.y - c.y) < h * 1.1));

    route = el('polyline', { fill: 'none', stroke: '#fff', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'stroke-dasharray': '1 7', opacity: 0 });
    route.style.transition = 'opacity .5s ease';
    ring = el('circle', { fill: 'none', 'stroke-width': 2, opacity: 0, r: r * 0.95 });
    rider = el('circle', { r: 6, fill: '#fff', stroke: '#5B86DD', 'stroke-width': 3, opacity: 0 });
    layer = el('g', { 'pointer-events': 'none' });
    layer.append(route, ring, rider);
    svg.appendChild(layer);

    if (!reduce) cells.forEach(cl => setTimeout(() => cl.p.style.opacity = 1, 120 + cl.d * 1.1));
    timer = setTimeout(() => play(), reduce ? 0 : 1100);
  }

  function copyBottom() { const c = document.querySelector('.hero-copy .ctas'); return c ? c.getBoundingClientRect().bottom - hero.getBoundingClientRect().top + 12 : H * 0.5; }

  function pickTarget() {
    const pool = cells.filter(c => c.edge > 0.3 && c !== lastTarget &&
      (mobile ? (c.x > r * 2 && c.x < W - r * 2 && c.y > copyBottom() + r && c.y < copyBottom() + r * 3.5) : (c.x > W * 0.62 && c.x < W - 360 && c.y > H * 0.22 && c.y < H * 0.78)));
    const list = pool.length ? pool : cells.filter(c => c.edge > 0.3);
    return list[Math.floor(rnd() * list.length)];
  }

  function pathTo(target) {
    const far = cells.filter(c => c.edge > 0.15 && Math.hypot(c.x - target.x, c.y - target.y) > r * 7 && Math.hypot(c.x - target.x, c.y - target.y) < r * 12);
    let cur = far.length ? far[Math.floor(rnd() * far.length)] : cells[0];
    const path = [cur];
    for (let i = 0; i < 40 && cur !== target; i++) {
      const nb = cur.nb.slice().sort((a, b) => Math.hypot(a.x - target.x, a.y - target.y) - Math.hypot(b.x - target.x, b.y - target.y));
      cur = (rnd() < 0.3 && nb[1] && path.indexOf(nb[1]) < 0) ? nb[1] : nb[0];
      if (!cur) break;
      path.push(cur);
    }
    return path;
  }

  function shuffleHealth() {
    cells.forEach(c => c.p.setAttribute('fill', c.base));
    const inner = cells.filter(c => c.edge > 0.25);
    const n = mobile ? 9 : 18;
    for (let i = 0; i < n && inner.length; i++) {
      const c = inner.splice(Math.floor(rnd() * inner.length), 1)[0];
      c.p.setAttribute('fill', i % 3 === 0 ? 'rgba(240,168,48,.55)' : 'rgba(63,182,139,.4)');
    }
  }

  function fill(scene) {
    callout.style.setProperty('--c', COLORS[scene.c]);
    document.getElementById('c-tag').textContent = scene.tag;
    document.getElementById('c-when').textContent = scene.when;
    document.getElementById('c-title').textContent = scene.title;
    document.getElementById('c-body').textContent = scene.body;
    document.getElementById('c-do').textContent = scene.act;
  }

  function place(target) {
    const cw = callout.offsetWidth, ch = callout.offsetHeight;
    let left = target.x + r * 1.4, top = target.y - 34;
    if (left + cw > W - 16) left = target.x - cw - r * 1.4;
    if (mobile) { left = Math.max(16, Math.min(W - cw - 16, target.x - cw / 2)); top = target.y + r * 1.4; }
    top = Math.max(mobile ? copyBottom() + 8 : 96, Math.min(H - ch - 20, top));
    callout.style.left = left + 'px'; callout.style.top = top + 'px';
  }

  function play(target, manual) {
    clearTimeout(timer); cancelAnimationFrame(raf);
    if (!cells.length) return;
    const scene = SCENES[sceneIdx];
    target = target || pickTarget();
    if (lastTarget && lastTarget !== target) lastTarget.p.setAttribute('fill', lastTarget.base);
    lastTarget = target;
    callout.classList.remove('show');
    ring.setAttribute('opacity', 0);
    shuffleHealth();

    const path = pathTo(target);
    const pts = path.map(c => [c.x, c.y]);
    route.setAttribute('points', pts.map(p => p.map(v => v.toFixed(1)).join(',')).join(' '));
    route.setAttribute('opacity', '.7');
    const segs = []; let total = 0;
    for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); segs.push(l); total += l; }

    const arrive = () => {
      const col = COLORS[scene.c];
      target.p.setAttribute('fill', rgba(col, .9));
      ring.setAttribute('cx', target.x); ring.setAttribute('cy', target.y);
      ring.setAttribute('stroke', col); ring.setAttribute('opacity', 1);
      if (!reduce) ring.animate([{ r: r * 0.95, opacity: 1 }, { r: r * 2.3, opacity: 0 }], { duration: 1200, iterations: 3, easing: 'ease-out' });
      fill(scene); place(target);
      callout.classList.add('show');
      if (!reduce) schedule(manual ? 7000 : 3500);
    };

    if (reduce || total === 0) { rider.setAttribute('opacity', 0); arrive(); return; }
    rider.setAttribute('opacity', 1);
    const dur = Math.min(1600, 600 + total * 1.8), t0 = performance.now();
    const step = now => {
      let k = Math.min(1, (now - t0) / dur);
      k = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      let dist = k * total, i = 0;
      while (i < segs.length - 1 && dist > segs[i]) { dist -= segs[i]; i++; }
      const f = segs[i] ? dist / segs[i] : 0;
      rider.setAttribute('cx', pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f);
      rider.setAttribute('cy', pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f);
      if (k < 1) raf = requestAnimationFrame(step); else arrive();
    };
    raf = requestAnimationFrame(step);
  }

  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(function next() {
      if (paused || document.hidden) { timer = setTimeout(next, 800); return; }
      callout.classList.remove('show');
      route.setAttribute('opacity', 0);
      timer = setTimeout(() => { sceneIdx = (sceneIdx + 1) % LOOP; play(); }, 400);
    }, ms);
  }

  callout.addEventListener('mouseenter', () => paused = true);
  callout.addEventListener('mouseleave', () => paused = false);

  build();
  let rt, lastW = innerWidth;
  addEventListener('resize', () => { if (innerWidth === lastW) return; lastW = innerWidth; clearTimeout(rt); rt = setTimeout(build, 200); });

  const form = document.getElementById('demo-form');
  const status = document.getElementById('form-status');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    status.className = 'form-status'; status.textContent = '';
    let firstBad = null;
    form.querySelectorAll('[required]').forEach(el => {
      const bad = !el.value.trim() || (el.type === 'email' && !el.checkValidity());
      el.classList.toggle('bad', bad);
      if (bad && !firstBad) firstBad = el;
    });
    if (firstBad) {
      status.className = 'form-status err';
      status.textContent = 'Please fill in your name, a valid work email and your company.';
      firstBad.focus();
      return;
    }
    const btn = form.querySelector('button');
    btn.disabled = true; btn.textContent = 'Sending…';
    try {
      const res = await fetch(form.action.replace('formsubmit.co/', 'formsubmit.co/ajax/'), {
        method: 'POST',
        headers: { 'Accept': 'application/json' },
        body: new FormData(form)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || String(data.success) === 'false') throw new Error(data.message || 'failed');
      form.reset();
      status.className = 'form-status ok';
      status.textContent = "Thanks, we've got your request. We'll reply within one working day.";
    } catch {
      status.className = 'form-status err';
      status.innerHTML = 'Your request didn\'t go through. Please try again, or email <a href="mailto:demo@geosha.ai">demo@geosha.ai</a>.';
    } finally {
      btn.disabled = false; btn.textContent = 'Request a demo';
    }
  });
  form.querySelectorAll('[required]').forEach(el => el.addEventListener('input', () => el.classList.remove('bad')));
})();
