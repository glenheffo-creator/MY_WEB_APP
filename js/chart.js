// Lightweight SVG line chart with an animated draw, crosshair and tooltip.
function renderLineChart(el, points, { unit = '', decimals = 1, emptyText = 'Add at least two measurements to see a chart.', min, max } = {}) {
  if (!el) return;
  if (points.length < 2) {
    el.innerHTML = `<div class="chart-empty">${emptyText}</div>`;
    return;
  }
  const W = Math.max(280, el.clientWidth || 600);
  const H = Math.min(260, Math.max(190, W * 0.42));
  const pad = { t: 20, r: 18, b: 28, l: 40 };
  const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;

  const times = points.map(p => new Date(p.date + 'T12:00:00').getTime());
  const vals = points.map(p => p.value);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const span = hi - lo || 1;
  lo -= span * 0.2; hi += span * 0.2;
  if (min != null) lo = Math.max(lo, min);
  if (max != null) hi = Math.min(hi, max);
  const t0 = times[0], t1 = times[times.length - 1] || t0 + 1;
  const x = t => pad.l + ((t - t0) / (t1 - t0 || 1)) * iw;
  const y = v => pad.t + (1 - (v - lo) / (hi - lo)) * ih;

  const xy = points.map((p, i) => [x(times[i]), y(p.value)]);
  const line = xy.map(([a, b], i) => `${i ? 'L' : 'M'}${a.toFixed(1)},${b.toFixed(1)}`).join(' ');
  const area = `${line} L${xy[xy.length - 1][0].toFixed(1)},${pad.t + ih} L${xy[0][0].toFixed(1)},${pad.t + ih} Z`;

  // 4 gridlines with rounded labels
  const ticks = [];
  for (let i = 0; i <= 3; i++) ticks.push(lo + ((hi - lo) * i) / 3);
  const fmtDate = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const xLabels = [0, Math.floor((points.length - 1) / 2), points.length - 1]
    .filter((v, i, a) => a.indexOf(v) === i)
    .map(i => `<text x="${xy[i][0]}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'}" class="chart-axis">${fmtDate(times[i])}</text>`)
    .join('');
  const last = xy[xy.length - 1];
  const fmt = v => `${(+v).toFixed(decimals)}${unit ? ' ' + unit : ''}`;

  el.innerHTML = `
  <svg class="chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Line chart">
    <defs>
      <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="var(--accent)" stop-opacity=".28"/>
        <stop offset="1" stop-color="var(--accent)" stop-opacity="0"/>
      </linearGradient>
    </defs>
    ${ticks.map(v => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" class="chart-grid"/>
      <text x="${pad.l - 8}" y="${y(v) + 4}" text-anchor="end" class="chart-axis">${v.toFixed(span < 5 ? 1 : 0)}</text>`).join('')}
    ${xLabels}
    <path d="${area}" fill="url(#areaGrad)" class="chart-area"/>
    <path d="${line}" class="chart-line" pathLength="1"/>
    <circle cx="${last[0]}" cy="${last[1]}" r="5" class="chart-dot-last"/>
    <g class="chart-hover" style="opacity:0">
      <line class="chart-cross" y1="${pad.t}" y2="${pad.t + ih}"/>
      <circle r="5" class="chart-dot"/>
    </g>
    <rect x="${pad.l}" y="0" width="${iw}" height="${H}" fill="transparent" class="chart-hit"/>
  </svg>
  <div class="chart-tip" style="opacity:0"></div>`;

  const svg = el.querySelector('svg');
  const hover = el.querySelector('.chart-hover');
  const cross = hover.querySelector('line');
  const dot = hover.querySelector('circle');
  const tip = el.querySelector('.chart-tip');

  const show = clientX => {
    const r = svg.getBoundingClientRect();
    const mx = ((clientX - r.left) / r.width) * W;
    let best = 0;
    xy.forEach(([px], i) => { if (Math.abs(px - mx) < Math.abs(xy[best][0] - mx)) best = i; });
    const [px, py] = xy[best];
    cross.setAttribute('x1', px); cross.setAttribute('x2', px);
    dot.setAttribute('cx', px); dot.setAttribute('cy', py);
    hover.style.opacity = 1;
    tip.innerHTML = `<b>${fmt(points[best].value)}</b><span>${fmtDate(times[best])}</span>`;
    tip.style.opacity = 1;
    const leftPx = (px / W) * r.width;
    tip.style.left = Math.min(Math.max(leftPx, 50), r.width - 50) + 'px';
    tip.style.top = ((py / H) * r.height - 12) + 'px';
  };
  const hide = () => { hover.style.opacity = 0; tip.style.opacity = 0; };
  svg.addEventListener('pointermove', e => show(e.clientX));
  svg.addEventListener('pointerdown', e => show(e.clientX));
  svg.addEventListener('pointerleave', hide);
}

// Single-series bar chart: thin rounded bars on a baseline, recessive grid,
// the highlighted bar labelled directly, and a tooltip on hover or tap.
function renderBarChart(el, bars, { fmt = v => String(v), label = 'Bar chart' } = {}) {
  if (!el) return;
  const W = Math.max(280, el.clientWidth || 600);
  const H = Math.min(240, Math.max(180, W * 0.4));
  const pad = { t: 30, r: 8, b: 28, l: 8 };
  const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
  const max = Math.max(...bars.map(b => b.value), 0) || 1;
  const slot = iw / bars.length;
  const bw = Math.max(10, Math.min(44, slot * 0.56));
  const y = v => pad.t + ih - (v / max) * ih;
  const r = 4;
  const barPath = (x, top, w, base) => {
    const h = base - top;
    if (h <= 0) return '';
    const rr = Math.min(r, h, w / 2);
    return `M${x},${base} V${top + rr} Q${x},${top} ${x + rr},${top} H${x + w - rr} Q${x + w},${top} ${x + w},${top + rr} V${base} Z`;
  };
  const base = pad.t + ih;
  el.innerHTML = `
  <svg class="chart bar-chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${label}">
    ${[0.5, 1].map(f => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(max * f)}" y2="${y(max * f)}" class="chart-grid"/>
      <text x="${pad.l}" y="${y(max * f) - 5}" class="chart-axis">${fmt(Math.round(max * f))}</text>`).join('')}
    <line x1="${pad.l}" x2="${W - pad.r}" y1="${base}" y2="${base}" class="chart-base"/>
    ${bars.map((b, i) => {
      const cx = pad.l + slot * i + slot / 2, x = cx - bw / 2;
      return `<g class="bar ${b.active ? 'active' : ''}" data-i="${i}">
        <rect x="${pad.l + slot * i}" y="${pad.t}" width="${slot}" height="${ih}" fill="transparent"/>
        <path d="${barPath(x, y(b.value), bw, base)}" class="bar-fill" style="animation-delay:${i * 60}ms"/>
        ${b.active ? `<text x="${cx}" y="${y(b.value) - 8}" text-anchor="middle" class="bar-value">${fmt(b.value)}</text>` : ''}
        <text x="${cx}" y="${H - 8}" text-anchor="middle" class="chart-axis ${b.active ? 'on' : ''}">${b.label}</text>
      </g>`;
    }).join('')}
  </svg>
  <div class="chart-tip" style="opacity:0"></div>`;
  const svg = el.querySelector('svg'), tip = el.querySelector('.chart-tip');
  const show = g => {
    const i = +g.dataset.i, b = bars[i], rect = svg.getBoundingClientRect();
    const cx = pad.l + slot * i + slot / 2;
    tip.innerHTML = `<b>${fmt(b.value)}</b><span>${b.title || b.label}</span>`;
    tip.style.opacity = 1;
    tip.style.left = Math.min(Math.max((cx / W) * rect.width, 50), rect.width - 50) + 'px';
    tip.style.top = ((y(b.value) / H) * rect.height - 10) + 'px';
    svg.querySelectorAll('.bar').forEach(x => x.classList.toggle('hover', x === g));
  };
  const hide = () => { tip.style.opacity = 0; svg.querySelectorAll('.bar').forEach(x => x.classList.remove('hover')); };
  svg.querySelectorAll('.bar').forEach(g => {
    g.addEventListener('pointerenter', () => show(g));
    g.addEventListener('pointerdown', () => show(g));
  });
  svg.addEventListener('pointerleave', hide);
}
