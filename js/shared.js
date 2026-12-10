// ---------------------------------------------------------------------------
// Helpers shared by the trainer app (app.js) and the client app (client.js):
// formatting and the calculations behind PRs, check-ins, habits, goals and packages.
// They read Store.state, so each app fills that in before rendering.
// ---------------------------------------------------------------------------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => (v === '' || v == null || isNaN(+v) ? null : +v);
const unit = () => Store.settings.unit || 'kg';

// ---------- Formatting helpers ----------
const toDate = iso => new Date(iso + 'T12:00:00');
const fmtDay = iso => toDate(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const fmtLong = iso => toDate(iso).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
const fmtShort = iso => toDate(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: '2-digit' });
function relDay(iso) {
  const diff = Math.round((toDate(iso) - toDate(today())) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === -1) return 'Yesterday';
  if (diff === 1) return 'Tomorrow';
  return diff < 0 ? `${-diff} days ago` : `In ${diff} days`;
}
const initials = name => name.trim().split(/\s+/).map(p => p[0]).slice(0, 2).join('').toUpperCase() || '?';
const fmtNum = n => Math.round(n).toLocaleString();
const dayKey = iso => DAYS[(toDate(iso).getDay() + 6) % 7];
function weekStart(iso = today()) { const d = toDate(iso); return addDays(iso, -((d.getDay() + 6) % 7)); }
const volume = w => w.exercises.reduce((s, e) => s + (+e.sets || 0) * (+e.reps || 0) * (+e.weight || 0), 0);

function avatar(c, cls = '') {
  if (c.photo && typeof imgAttr === 'function') return `<div class="avatar ${cls}"><img ${imgAttr(c.photo)} alt=""></div>`;
  return `<div class="avatar ${cls}" style="background:linear-gradient(135deg,hsl(${c.hue},70%,50%),hsl(${c.hue + 40},70%,30%))">${esc(initials(c.name))}</div>`;
}
const empty = (ic, title, text) => `<div class="empty">${icon(ic)}<b>${title}</b>${text}</div>`;

// ---------- Data queries ----------
const sessionsOn = iso => Store.sessions.filter(s => s.date === iso && Store.client(s.clientId)).sort((a, b) => a.time.localeCompare(b.time));
function workoutsThisWeek() {
  const start = weekStart(), end = addDays(start, 6);
  const out = [];
  Store.clients.forEach(c => c.workouts.forEach(w => { if (w.date >= start && w.date <= end) out.push({ ...w, client: c }); }));
  return out;
}
function nextSession(clientId) {
  const t = today();
  return Store.sessions.filter(s => s.clientId === clientId && s.date >= t && !s.done).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0];
}
const sortedProgress = c => [...c.progress].sort((a, b) => a.date.localeCompare(b.date));

// ---------- Personal bests ----------
const exKey = n => (n || '').trim().toLowerCase();
/** A set beats the record if it is heavier, or the same weight for more reps (bodyweight: more reps). */
const beats = (e, b) => e.weight > b.weight || (e.weight === b.weight && e.reps > b.reps);
/**
 * Walks a client's workouts in date order. Returns each exercise's best and first entry,
 * and every time a record was broken (the first time an exercise is logged is not a PR).
 */
function prData(c) {
  const best = new Map(), first = new Map(), events = [];
  [...c.workouts].sort((a, b) => a.date.localeCompare(b.date)).forEach(w => w.exercises.forEach((e, i) => {
    const k = exKey(e.name);
    if (!k) return;
    const rec = { name: e.name.trim(), weight: +e.weight || 0, reps: +e.reps || 0, date: w.date, workoutId: w.id, i };
    const b = best.get(k);
    if (!b) { best.set(k, rec); first.set(k, rec); return; }
    if (beats(rec, b)) { events.push({ ...rec, prev: b }); best.set(k, rec); }
  }));
  return { best, first, events };
}
const fmtLift = r => (r.weight > 0 ? `${r.weight} ${unit()} × ${r.reps}` : `${r.reps} reps`);
function prGain(r, prev) {
  if (r.weight > prev.weight && prev.weight > 0) return `+${+(r.weight - prev.weight).toFixed(2)} ${unit()}`;
  if (r.weight === prev.weight && r.reps > prev.reps) return `+${r.reps - prev.reps} rep${r.reps - prev.reps === 1 ? '' : 's'}`;
  return r.weight > 0 && prev.weight === 0 ? 'First weighted' : '';
}

// ---------- Weekly check-ins ----------
const RATINGS = [
  { key: 'energy', label: 'Energy', low: 'Drained', high: 'Buzzing' },
  { key: 'sleep', label: 'Sleep', low: 'Poor', high: 'Great' },
  { key: 'mood', label: 'Mood', low: 'Low', high: 'Great' },
  { key: 'stress', label: 'Stress', low: 'Calm', high: 'Very high', invert: true },
  { key: 'nutrition', label: 'Nutrition', low: 'Off plan', high: 'On plan' },
];
const CHECKIN_EVERY = 7; // days
/** Overall wellbeing out of 5 (stress counts in reverse). */
function wellbeing(ci) {
  const vals = RATINGS.map(r => ci[r.key]).map((v, i) => (v == null ? null : RATINGS[i].invert ? 6 - v : +v)).filter(v => v != null);
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}
const sortedCheckins = c => [...(c.checkins || [])].sort((a, b) => a.date.localeCompare(b.date));
function checkinStatus(c) {
  const last = sortedCheckins(c).pop();
  const days = last ? Math.round((toDate(today()) - toDate(last.date)) / 86400000) : null;
  return { last, days, due: !last || days >= CHECKIN_EVERY };
}
const scoreClass = v => (v == null ? '' : v >= 4 ? 'good' : v >= 3 ? 'ok' : 'low');

// ---------- Habits ----------
const HABIT_PRESETS = [['Drink 2 L water', '2 litres'], ['10k steps', '10,000 steps'], ['8 hours sleep', '8 h'], ['Hit protein target', ''],
  ['Stretch 10 minutes', '10 min'], ['Eat 5 portions of veg', '5 portions'], ['No alcohol', ''], ['Walk 30 minutes', '30 min']];
/** Streaks and completion for one habit. Today not ticked yet does not break the streak. */
function habitStats(h) {
  const done = new Set(h.done || []), t = today();
  let cur = 0, d = done.has(t) ? t : addDays(t, -1);
  while (done.has(d)) { cur++; d = addDays(d, -1); }
  let best = 0, run = 0, prev = null;
  [...done].sort().forEach(x => { run = prev && addDays(prev, 1) === x ? run + 1 : 1; best = Math.max(best, run); prev = x; });
  let hits = 0;
  for (let i = 0; i < 30; i++) if (done.has(addDays(t, -i))) hits++;
  return { cur, best, pct: Math.round((hits / 30) * 100), today: done.has(t) };
}

// ---------- Goals ----------
const GOAL_TYPES = [['weight', 'Weight'], ['bodyFat', 'Body fat'], ['measure', 'Size'], ['lift', 'Lift'], ['custom', 'Other']];
function goalTitle(g) {
  if (g.title) return g.title;
  if (g.type === 'weight') return 'Body weight';
  if (g.type === 'bodyFat') return 'Body fat';
  if (g.type === 'measure') return (MEASUREMENTS.find(m => m.key === g.metric) || {}).label || 'Measurement';
  if (g.type === 'lift') return g.exercise || 'Lift';
  return 'Goal';
}
function goalUnit(g) {
  if (g.type === 'weight' || g.type === 'lift') return unit();
  if (g.type === 'bodyFat') return '%';
  if (g.type === 'measure') return 'cm';
  return g.unit || '';
}
/** Latest value for a goal: measurements, best lift, or the number entered by hand. */
function goalCurrent(c, g) {
  if (g.type === 'lift') { const r = prData(c).best.get(exKey(g.exercise)); return r ? r.weight : null; }
  if (g.type === 'custom') return g.current ?? null;
  const key = g.type === 'measure' ? g.metric : g.type;
  const p = sortedProgress(c).filter(x => x[key] != null && x[key] !== '').pop();
  return p ? +p[key] : null;
}
function goalProgress(c, g) {
  const cur = goalCurrent(c, g), span = g.target - g.start;
  const pct = cur == null ? 0 : span === 0 ? 100 : Math.max(0, Math.min(100, ((cur - g.start) / span) * 100));
  const reached = cur != null && (span >= 0 ? cur >= g.target : cur <= g.target);
  return { cur, pct: reached ? 100 : pct, reached, left: cur == null ? null : Math.abs(g.target - cur) };
}
const fmtVal = v => (v == null ? '–' : `${+(+v).toFixed(1)}`);
/** Marks newly reached goals as achieved and returns celebration messages. */
function checkGoals() {
  const msgs = [];
  Store.clients.forEach(c => (c.goals || []).forEach(g => {
    if (!g.achievedAt && goalProgress(c, g).reached) { g.achievedAt = today(); msgs.push(`🎯 Goal reached! ${c.name.split(' ')[0]}: ${goalTitle(g)} ${fmtVal(g.target)} ${goalUnit(g)}`.trim()); }
  }));
  return msgs;
}
const activeGoal = c => (c.goals || []).find(g => !g.achievedAt);

// ---------- Packages & payments ----------
const currency = () => Store.settings.currency || '£';
function money(n) {
  n = +n || 0;
  const s = Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
  return `${n < 0 ? '-' : ''}${currency()}${s}`;
}
/** Sessions bought vs used, and money charged vs paid. Sessions ticked off from the first package date count as used. */
function billing(c) {
  const packs = c.packages || [], pays = c.payments || [];
  const since = packs.map(p => p.date).sort()[0];
  const used = since ? Store.sessions.filter(s => s.clientId === c.id && s.done && s.date >= since).length : 0;
  const bought = packs.reduce((t, p) => t + (+p.sessions || 0), 0);
  const charged = packs.reduce((t, p) => t + (+p.price || 0), 0);
  const paid = pays.reduce((t, p) => t + (+p.amount || 0), 0);
  return { active: packs.length > 0, bought, used, left: bought - used, charged, paid, owed: Math.round((charged - paid) * 100) / 100 };
}
