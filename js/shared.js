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

// ---------------------------------------------------------------------------
// Images: shrink a chosen photo to a JPEG data URL
// ---------------------------------------------------------------------------
function readImage(file, maxSize = 900, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Could not read that image'));
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// ---------------------------------------------------------------------------
// Entries logged in the client app. The coach app merges them into the client's
// record; the client app applies them on top of what it loaded. Applying the
// same entry twice changes nothing. Only known fields are copied.
// ---------------------------------------------------------------------------
const ENTRY_LISTS = { workout: 'workouts', checkin: 'checkins', progress: 'progress', photo: 'photos' };
const PHOTO_PATH = /^[0-9a-f-]{36}\/[A-Za-z0-9_-]+\/c-[A-Za-z0-9_-]+\.jpg$/;
function applyEntry(c, kind, d) {
  if (!c || !d || typeof d !== 'object' || !/^[A-Za-z0-9_-]{1,40}$/.test(d.id || '')) return false;
  const txt = (v, n = 500) => String(v ?? '').trim().slice(0, n);
  const val = v => (v === '' || v == null || !isFinite(+v) || +v < 0 ? null : Math.round(+v * 100) / 100);
  const isDay = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const has = (list, id) => (c[list] || []).some(x => x.id === id);
  const setWeight = (date, w, id) => {
    const p = (c.progress ||= []).find(x => x.date === date);
    if (p) p.weight = w; else c.progress.push({ id, date, ...Object.fromEntries(MEASUREMENTS.map(m => [m.key, null])), weight: w, source: 'client' });
  };
  if (kind === 'workout') {
    if (!isDay(d.date) || has('workouts', d.id)) return false;
    const exercises = (Array.isArray(d.exercises) ? d.exercises : []).slice(0, 40)
      .map(e => ({ name: txt(e?.name, 80), sets: val(e?.sets) ?? 0, reps: val(e?.reps) ?? 0, weight: val(e?.weight) ?? 0 })).filter(e => e.name);
    if (!exercises.length) return false;
    const w = { id: d.id, date: d.date, name: txt(d.name, 80) || 'Workout', notes: txt(d.notes), exercises, source: 'client' };
    if (txt(d.voiceNote)) w.voiceNote = txt(d.voiceNote, 2000);
    (c.workouts ||= []).push(w);
    return true;
  }
  if (kind === 'checkin') {
    if (!isDay(d.date) || has('checkins', d.id)) return false;
    const ci = { id: d.id, date: d.date, weight: val(d.weight), wins: txt(d.wins, 1000), struggles: txt(d.struggles, 1000), source: 'client' };
    RATINGS.forEach(r => { const n = val(d[r.key]); ci[r.key] = n >= 1 && n <= 5 ? Math.round(n) : null; });
    (c.checkins ||= []).push(ci);
    if (ci.weight != null) setWeight(ci.date, ci.weight, 'w' + d.id.slice(0, 39));
    return true;
  }
  if (kind === 'progress') {
    if (!isDay(d.date) || has('progress', d.id)) return false;
    const p = { id: d.id, date: d.date, source: 'client' };
    MEASUREMENTS.forEach(m => { p[m.key] = val(d[m.key]); });
    if (MEASUREMENTS.every(m => p[m.key] == null)) return false;
    (c.progress ||= []).push(p);
    return true;
  }
  if (kind === 'habit') {
    const h = (c.habits || []).find(x => x.id === d.habitId);
    if (!h || !isDay(d.date)) return false;
    const done = new Set(h.done || []);
    d.done ? done.add(d.date) : done.delete(d.date);
    h.done = [...done].sort();
    return true;
  }
  if (kind === 'photo') {
    if (!isDay(d.date) || !PHOTO_PATH.test(d.path || '') || has('photos', d.id)) return false;
    (c.photos ||= []).push({ id: d.id, date: d.date, src: d.path, note: txt(d.note, 200), source: 'client' });
    return true;
  }
  if (kind === 'remove') {
    const list = ENTRY_LISTS[d.type];
    if (!list || !c[list]) return false;
    const before = c[list].length;
    c[list] = c[list].filter(x => !(x.id === d.target && x.source === 'client'));
    return c[list].length !== before;
  }
  return false;
}

/** "logged a workout, checked in and ticked 2 habits" */
function entrySummary(entries) {
  const n = k => entries.filter(e => e.kind === k).length;
  const plural = (k, one, many) => (n(k) ? (n(k) === 1 ? one : many.replace('#', n(k))) : '');
  return [
    plural('workout', 'logged a workout', 'logged # workouts'),
    plural('checkin', 'checked in', 'sent # check-ins'),
    plural('progress', 'added measurements', 'added measurements # times'),
    plural('photo', 'sent a photo', 'sent # photos'),
    plural('habit', 'ticked a habit', 'ticked # habits'),
  ].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' and $1') || 'made changes';
}

// ---------------------------------------------------------------------------
// Messages (shared by the coach and client apps)
// ---------------------------------------------------------------------------
const chatTime = iso => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
function chatDayLabel(iso) {
  const day = isoDate(new Date(iso)), rel = relDay(day);
  return rel === 'Today' || rel === 'Yesterday' ? rel : fmtLong(day);
}
/** Short "time ago" for conversation lists. */
function chatWhen(iso) {
  const day = isoDate(new Date(iso));
  if (day === today()) return chatTime(iso);
  if (relDay(day) === 'Yesterday') return 'Yesterday';
  return fmtShort(day);
}
/** Message bubbles, oldest first, with day dividers. `me` is 'trainer' or 'client'. */
function chatThreadHTML(list, me, emptyText) {
  if (!list.length) return `<div class="chat-empty">${icon('send')}<p>${esc(emptyText)}</p></div>`;
  const lastMine = [...list].reverse().find(m => m.sender === me);
  let day = '';
  return list.map((m, i) => {
    const d = isoDate(new Date(m.created_at));
    const divider = d !== day ? `<div class="chat-day">${esc(chatDayLabel(m.created_at))}</div>` : '';
    day = d;
    const next = list[i + 1];
    const tail = !next || next.sender !== m.sender || isoDate(new Date(next.created_at)) !== d;
    const mine = m.sender === me;
    return `${divider}<div class="bubble ${mine ? 'mine' : 'theirs'} ${tail ? 'tail' : ''} ${m.pending ? 'pending' : ''}" data-id="${esc(m.id)}">
      <div class="bubble-text">${esc(m.body)}</div>
      <div class="bubble-meta">${m.pending ? 'Sending…' : chatTime(m.created_at)}${mine && m === lastMine && m.read_at ? ' · Seen' : ''}</div></div>`;
  }).join('');
}
function chatComposerHTML(placeholder) {
  return `<form class="chat-composer" data-chat-form>
    <textarea name="body" rows="1" maxlength="2000" placeholder="${esc(placeholder)}" aria-label="Message" required></textarea>
    <button class="chat-send" type="submit" aria-label="Send">${icon('send')}</button>
  </form>`;
}
/** Grow the box with its text; Enter sends on a computer, Shift+Enter adds a line. */
document.addEventListener('input', e => {
  if (!e.target.matches('.chat-composer textarea')) return;
  e.target.style.height = 'auto';
  e.target.style.height = Math.min(e.target.scrollHeight, 140) + 'px';
});
document.addEventListener('keydown', e => {
  if (!e.target.matches('.chat-composer textarea') || e.key !== 'Enter' || e.shiftKey || matchMedia('(pointer: coarse)').matches) return;
  e.preventDefault();
  e.target.form.requestSubmit();
});
function scrollChatToEnd(smooth = false) {
  requestAnimationFrame(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }));
}
