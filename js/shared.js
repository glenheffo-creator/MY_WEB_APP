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
const volume = w => w.exercises.reduce((s, e) => s + (e.setsData?.length
  ? e.setsData.reduce((t, x) => t + (+x.reps || 0) * (+x.weight || 0), 0)
  : (+e.sets || 0) * (+e.reps || 0) * (+e.weight || 0)), 0);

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
    if (!(+e.weight) && !(+e.reps)) return; // timed or distance work isn't a lift PR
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
      .map(e => {
        const x = { name: txt(e?.name, 80), sets: val(e?.sets) ?? 0, reps: val(e?.reps) ?? 0, weight: val(e?.weight) ?? 0 };
        if (TRACKS[e?.track] && e.track !== 'wr') x.track = e.track;
        if (Array.isArray(e?.setsData)) x.setsData = e.setsData.slice(0, 30).map(s => Object.fromEntries(['weight', 'reps', 'time', 'distance'].filter(k => val(s?.[k]) != null).map(k => [k, val(s[k])])));
        if (val(e?.time) != null) x.time = val(e.time);
        if (val(e?.distance) != null) x.distance = val(e.distance);
        if (txt(e?.label, 4)) x.label = txt(e.label, 4);
        if (e?.joined) x.joined = true;
        if (txt(e?.tempo, 20)) x.tempo = txt(e.tempo, 20);
        if (txt(e?.notes)) x.notes = txt(e.notes, 300);
        return x;
      }).filter(e => e.name);
    if (!exercises.length) return false;
    const w = { id: d.id, date: d.date, name: txt(d.name, 80) || 'Workout', notes: txt(d.notes), exercises, source: 'client' };
    if (txt(d.voiceNote)) w.voiceNote = txt(d.voiceNote, 2000);
    if (/^[A-Za-z0-9_-]{1,40}$/.test(d.prescribedId || '')) w.prescribedId = d.prescribedId;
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

// ---------------------------------------------------------------------------
// Prescribed workouts: exercises can be joined into supersets / tri-sets /
// giant sets, carry tempo, rest and notes, and record weight × reps, reps,
// time, weight × time, or distance & time per set.
// ---------------------------------------------------------------------------
const TRACKS = {
  wr: { label: 'Weight × reps', fields: ['weight', 'reps'] },
  r: { label: 'Reps only', fields: ['reps'] },
  t: { label: 'Time', fields: ['time'] },
  tw: { label: 'Weight × time', fields: ['weight', 'time'] },
  dt: { label: 'Distance & time', fields: ['distance', 'time'] },
};
const FIELD_LABELS = { weight: () => unit(), reps: () => 'Reps', time: () => 'Time', distance: () => 'Metres' };
const trackOf = e => (TRACKS[e?.track] ? e.track : 'wr');
const isTimed = e => ['t', 'tw', 'dt'].includes(trackOf(e));

/** "90", "90s", "1:30", "2m", "1m30s", "1.5 min" -> seconds */
function parseTime(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return null;
  let m;
  if ((m = s.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/))) return m[3] != null ? +m[1] * 3600 + +m[2] * 60 + +m[3] : +m[1] * 60 + +m[2];
  if ((m = s.match(/^(?:(\d+(?:\.\d+)?)\s*(?:m|min|mins|minutes?))?\s*(?:(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?))?$/)) && (m[1] || m[2])) return Math.round((+m[1] || 0) * 60 + (+m[2] || 0));
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(+s);
  return null;
}
function fmtTime(sec) {
  if (sec == null || sec === '' || !isFinite(sec)) return '';
  sec = Math.round(+sec);
  if (sec < 60) return `${sec}s`;
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/** Splits exercises into groups. An exercise with `joined` belongs with the one above. */
function exerciseGroups(list) {
  const groups = [];
  (list || []).forEach((e, i) => { if (!e.joined || !groups.length) groups.push([]); groups[groups.length - 1].push({ e, i }); });
  return groups.map((g, gi) => {
    const letter = gi < 26 ? String.fromCharCode(65 + gi) : `G${gi + 1}`;
    const kind = g.length === 1 ? '' : g.length === 2 ? 'Superset' : g.length === 3 ? 'Tri-set' : 'Giant set';
    return { letter, kind, items: g.map((x, j) => ({ ...x, label: g.length > 1 ? `${letter}${j + 1}` : letter })) };
  });
}

/** "4 × 8–10 · 60 kg · Tempo 3-1-1-0 · Rest 90s" */
function prescriptionLine(e) {
  const tr = trackOf(e), bits = [];
  const sets = e.sets ? `${e.sets} × ` : '';
  if (tr === 'wr' || tr === 'r') bits.push(`${sets}${e.reps || '?'}${/^\d+$/.test(String(e.reps || '')) ? ' reps' : ''}`);
  if (tr === 't' || tr === 'tw') bits.push(`${sets}${e.time || '?'}`);
  if (tr === 'dt') bits.push(`${sets}${e.distance ? e.distance + ' m' : '?'}${e.time ? ' in ' + e.time : ''}`);
  if ((tr === 'wr' || tr === 'tw') && e.weight) bits.push(/^[\d.]+$/.test(String(e.weight)) ? `${e.weight} ${unit()}` : e.weight);
  if (e.tempo) bits.push(`Tempo ${e.tempo}`);
  if (e.rest) bits.push(`Rest ${/^\d+$/.test(String(e.rest)) ? e.rest + 's' : e.rest}`);
  return bits.join(' · ');
}

const scheduleText = p => (p.date ? fmtShort(p.date) : (p.days || []).length ? (p.days.length === 7 ? 'Every day' : DAYS.filter(d => p.days.includes(d)).map(d => DAY_NAMES[d].slice(0, 3)).join(' · ')) : 'Any day');
const activePrescribed = c => (c.prescribed || []).filter(p => !p.archived);
function workoutsForDay(c, date = today()) {
  return activePrescribed(c).filter(p => p.date === date || (!p.date && (p.days || []).includes(dayKey(date))));
}

/** Every logged instance of an exercise, newest first. */
function exerciseHistory(c, name) {
  const k = exKey(name), out = [];
  [...(c.workouts || [])].sort((a, b) => b.date.localeCompare(a.date)).forEach(w => w.exercises.forEach(e => { if (exKey(e.name) === k) out.push({ date: w.date, workoutId: w.id, e }); }));
  return out;
}
const lastPerformance = (c, name) => exerciseHistory(c, name)[0];

/** Sets as text: "60×10 · 60×9 · 62.5×8" */
function setsText(e) {
  const tr = trackOf(e), sets = e.setsData || [];
  if (!sets.length) {
    if (tr === 'wr') return +e.weight ? `${e.sets} × ${e.reps} @ ${e.weight} ${unit()}` : `${e.sets} × ${e.reps}`;
    return '';
  }
  return sets.map(s => {
    if (tr === 'wr') return +s.weight ? `${s.weight}×${s.reps ?? 0}` : `${s.reps ?? 0}`;
    if (tr === 'r') return `${s.reps ?? 0}`;
    if (tr === 't') return fmtTime(s.time);
    if (tr === 'tw') return `${+s.weight ? s.weight + ' ' + unit() + ' · ' : ''}${fmtTime(s.time)}`;
    return `${s.distance ?? '?'} m ${s.time != null ? 'in ' + fmtTime(s.time) : ''}`.trim();
  }).join(' · ');
}
const repsCell = e => (isTimed(e) ? fmtTime(e.time) || '—' : e.reps);
const weightCell = e => (trackOf(e) === 'dt' ? (e.distance ? `${e.distance} m` : '—') : +e.weight ? `${e.weight} ${unit()}` : trackOf(e) === 't' ? '—' : 'BW');
/** Extra line under an exercise name in workout history. */
function exDetailHTML(e) {
  const bits = [];
  if (e.label) bits.push(`<b class="ex-label">${esc(e.label)}</b>`);
  const st = e.setsData?.length ? setsText(e) : '';
  if (st) bits.push(esc(st));
  if (e.tempo) bits.push(`Tempo ${esc(e.tempo)}`);
  if (e.notes) bits.push(`“${esc(e.notes)}”`);
  return bits.length ? `<div class="set-line">${bits.join(' · ')}</div>` : '';
}

/** What to aim for today, based on last time. */
function progressionTip(c, e) {
  const last = lastPerformance(c, e.name);
  if (!last) return '';
  const le = last.e, tr = trackOf(e), sets = le.setsData?.length ? le.setsData : [{ weight: le.weight, reps: le.reps, time: le.time, distance: le.distance }];
  const max = k => Math.max(0, ...sets.map(s => +s[k] || 0));
  const times = sets.map(s => +s.time).filter(x => x > 0);
  if (tr === 'wr') {
    const topW = max('weight');
    const range = String(e.reps || '').match(/(\d+)\s*(?:[-–to]+\s*(\d+))?/);
    const target = range ? +(range[2] || range[1]) : null;
    const hit = target != null && sets.every(s => (+s.reps || 0) >= target);
    if (!topW) return hit ? 'Hit every rep last time: add weight or reps' : `Beat ${max('reps')} reps`;
    if (hit) return `Try ${+(topW + (unit() === 'lb' ? 5 : 2.5)).toFixed(2)} ${unit()}`;
    return target != null ? `Aim for ${target} reps at ${topW} ${unit()}` : `Beat ${topW} ${unit()} × ${max('reps')}`;
  }
  if (tr === 'r') return `Beat ${max('reps')} reps`;
  if (tr === 'dt') return times.length ? `Beat ${fmtTime(Math.min(...times))}` : '';
  return times.length ? `Beat ${fmtTime(Math.max(...times))}` : '';
}

// ---------- Recorder: log a prescribed workout set by set ----------
function recSetRow(tr, n, s = {}, target = {}) {
  const f = TRACKS[tr].fields;
  const ph = { weight: target.weight && /^[\d.]+$/.test(String(target.weight)) ? target.weight : '', reps: /^\d+$/.test(String(target.reps || '')) ? target.reps : String(target.reps || '').match(/\d+/)?.[0] || '', time: target.time || '', distance: target.distance || '' };
  const input = k => k === 'time'
    ? `<input class="input" data-f="time" inputmode="text" placeholder="${esc(ph.time || '0:30')}" value="${s.time != null ? esc(fmtTime(s.time)) : ''}" aria-label="Time">`
    : `<input class="input" data-f="${k}" type="number" inputmode="decimal" min="0" step="${k === 'weight' ? '0.5' : '1'}" placeholder="${esc(ph[k])}" value="${s[k] ?? ''}" aria-label="${FIELD_LABELS[k]()}">`;
  return `<div class="rec-set ${s.done ? 'done' : ''}" style="--cols:${f.length}"><span class="rec-n">${n}</span>${f.map(input).join('')}
    <button type="button" class="rec-done" data-rec="done" aria-label="Mark set done">${icon('check')}</button></div>`;
}
function recExerciseHTML(c, e, i, label, extra = false) {
  const tr = trackOf(e), last = lastPerformance(c, e.name), tip = e.name ? progressionTip(c, e) : '';
  const lastSets = last?.e.setsData?.length ? last.e.setsData : +last?.e.weight ? [{ weight: +last.e.weight }] : [];
  const n = Math.max(1, +e.sets || (extra ? 3 : lastSets.length) || 3);
  // Pre-fill weights with what was lifted last time, set by set
  const rows = Array.from({ length: n }, (_, j) => {
    const prev = lastSets[j] || lastSets[lastSets.length - 1];
    const pre = (tr === 'wr' || tr === 'tw') && prev?.weight ? { weight: prev.weight } : {};
    return recSetRow(tr, j + 1, pre, e);
  }).join('');
  return `<div class="rec-ex" data-i="${i}" data-track="${tr}">
    <div class="rec-top">
      ${label ? `<span class="rec-label">${esc(label)}</span>` : ''}
      <div class="grow">${extra ? `<input class="input rec-name" data-f="name" placeholder="Exercise name" list="exerciseList" aria-label="Exercise name">` : `<div class="rec-title">${esc(e.name)}</div>`}
        ${!extra && prescriptionLine(e) ? `<div class="rec-presc">${esc(prescriptionLine(e))}</div>` : ''}</div>
    </div>
    ${e.notes && !extra ? `<div class="rec-coach">${icon('edit')}${esc(e.notes)}</div>` : ''}
    ${last && !extra ? `<div class="rec-last"><span>Last time · ${esc(relDay(last.date))}: <b>${esc(setsText(last.e) || '—')}</b></span>${tip ? `<span class="chip accent">${icon('trend')}${esc(tip)}</span>` : ''}</div>` : ''}
    <div class="rec-head" style="--cols:${TRACKS[tr].fields.length}"><span>Set</span>${TRACKS[tr].fields.map(k => `<span>${FIELD_LABELS[k]()}</span>`).join('')}<span></span></div>
    <div class="rec-sets">${rows}</div>
    <div class="rec-actions">
      <button type="button" class="btn btn-ghost btn-sm" data-rec="add-set">${icon('plus')}Set</button>
      <button type="button" class="btn btn-ghost btn-sm" data-rec="del-set">${icon('x')}Set</button>
      <div class="rec-note"><input class="input" data-f="notes" placeholder="Notes (felt easy, pain, etc.)" maxlength="300"><button type="button" class="icon-btn plain rec-mic" data-rec="dictate" aria-label="Speak a note">${icon('mic')}</button></div>
    </div>
  </div>`;
}
function recorderHTML(c, p) {
  const groups = exerciseGroups(p.exercises);
  return `<form class="recorder">
    <datalist id="exerciseList">${[...new Set([...(c.workouts || []).flatMap(w => w.exercises.map(e => e.name)), ...EXERCISE_LIBRARY.map(e => e.name)])].map(n => `<option value="${esc(n)}">`).join('')}</datalist>
    <div class="field-row">
      <div class="field"><label>Workout</label><input name="name" value="${esc(p.name || '')}" required></div>
      <div class="field"><label>Date</label><input name="date" type="date" value="${today()}" max="${today()}" required></div>
    </div>
    ${p.notes ? `<div class="rec-coach" style="margin-bottom:12px">${icon('edit')}${esc(p.notes)}</div>` : ''}
    <p class="muted small" style="margin:0 0 10px">Fill in each set, or tap ✓ to use the target. Last time's weights are filled in for you.</p>
    <div id="recList">
    ${groups.map(g => `<div class="rec-group ${g.kind ? 'multi' : ''}">
      ${g.kind ? `<div class="rec-group-head">${icon('refresh')}${g.kind} ${g.letter}<span>Do one set of each, then repeat</span></div>` : ''}
      ${g.items.map(x => recExerciseHTML(c, x.e, x.i, g.kind ? x.label : g.letter)).join('')}
    </div>`).join('')}
    </div>
    <button type="button" class="btn btn-secondary btn-block btn-sm" data-rec="add-ex" style="margin:6px 0 16px">${icon('plus')}Add another exercise</button>
    <div class="field"><label>Workout notes</label>
      <div class="rec-note"><textarea name="notes" rows="2" placeholder="How did it go? Type or tap the mic." maxlength="1000"></textarea><button type="button" class="icon-btn plain rec-mic" data-rec="dictate" aria-label="Speak a note">${icon('mic')}</button></div></div>
    <div class="sheet-actions"><button class="btn btn-primary" type="submit">${icon('check')}Save workout</button></div>
  </form>`;
}

/** Reads the recorder into a workout record. */
function readRecorder(form, p) {
  const groups = exerciseGroups(p.exercises), labelOf = new Map();
  groups.forEach(g => g.items.forEach(x => labelOf.set(String(x.i), g.kind ? x.label : '')));
  const exercises = [];
  $$('.rec-ex', form).forEach(el => {
    const i = el.dataset.i, base = p.exercises[+i] || {};
    const name = (el.querySelector('[data-f=name]')?.value || base.name || '').trim();
    if (!name) return;
    const tr = el.dataset.track, fields = TRACKS[tr].fields;
    const setsData = $$('.rec-set', el).map(row => {
      const s = {};
      fields.forEach(k => {
        const v = row.querySelector(`[data-f=${k}]`).value.trim();
        s[k] = k === 'time' ? parseTime(v) : num(v);
      });
      return s;
    }).filter(s => fields.some(k => s[k] != null));
    if (!setsData.length) return;
    const top = [...setsData].sort((a, b) => (+b.weight || 0) - (+a.weight || 0) || (+b.reps || 0) - (+a.reps || 0))[0];
    const times = setsData.map(s => s.time).filter(t => t != null);
    const e = { name, sets: setsData.length, reps: +top.reps || 0, weight: +top.weight || 0, track: tr, setsData };
    if (times.length) e.time = tr === 'dt' ? Math.min(...times) : Math.max(...times);
    if (tr === 'dt') e.distance = Math.max(...setsData.map(s => +s.distance || 0));
    if (labelOf.get(i)) { e.label = labelOf.get(i); e.joined = !!base.joined; }
    if (base.tempo) e.tempo = base.tempo;
    const note = el.querySelector('[data-f=notes]').value.trim();
    if (note) e.notes = note;
    exercises.push(e);
  });
  const d = Object.fromEntries(new FormData(form));
  return { id: uid(), date: d.date, name: (d.name || p.name || 'Workout').trim(), notes: (d.notes || '').trim(), exercises, prescribedId: p.id || undefined };
}

/** Speak into a text box (adds to what's there). */
function dictateInto(box, btn) {
  if (!box) return;
  if (typeof Voice === 'undefined' || !Voice.supported) { box.focus(); toast('Tap the box and use your keyboard’s 🎤 dictation key'); return; }
  if (Voice.listening()) { Voice.stop(); return; }
  const before = box.value.trim();
  const ok = Voice.start({
    onText: fin => { box.value = [before, fin].filter(Boolean).join(' '); },
    onEnd: err => { btn.classList.remove('recording'); if (err === 'not-allowed' || err === 'service-not-allowed') toast('Microphone blocked. Allow it for this site in your browser settings.', true); },
  });
  if (ok) btn.classList.add('recording');
}

// Recorder buttons (both apps)
let extraExercises = 0;
document.addEventListener('click', e => {
  const b = e.target.closest('[data-rec]');
  if (!b) return;
  e.preventDefault();
  const ex = b.closest('.rec-ex'), a = b.dataset.rec;
  if (a === 'done') {
    const row = b.closest('.rec-set');
    row.classList.toggle('done');
    if (row.classList.contains('done')) row.querySelectorAll('input').forEach(i => { if (!i.value && i.placeholder) i.value = i.placeholder; });
  }
  if (a === 'add-set') {
    const rows = $$('.rec-set', ex), last = rows[rows.length - 1];
    const copy = last.cloneNode(true);
    copy.classList.remove('done');
    copy.querySelectorAll('input').forEach(i => { if (i.dataset.f !== 'weight') i.value = ''; });
    copy.querySelector('.rec-n').textContent = rows.length + 1;
    last.after(copy);
  }
  if (a === 'del-set') { const rows = $$('.rec-set', ex); if (rows.length > 1) rows[rows.length - 1].remove(); }
  if (a === 'dictate') dictateInto(b.parentElement.querySelector('input, textarea'), b);
  if (a === 'add-ex') {
    const tmp = document.createElement('div');
    tmp.innerHTML = `<div class="rec-group">${recExerciseHTML({ workouts: [] }, { name: '', sets: 3 }, 'x' + ++extraExercises, '+', true)}</div>`;
    const g = tmp.firstElementChild;
    $('#recList').appendChild(g);
    hydrateIcons(g);
    g.querySelector('input').focus();
  }
});

/** Compact view of a prescribed workout, grouped (A1/A2 …). */
function pwPreviewHTML(p) {
  return exerciseGroups(p.exercises).map(g => `<div class="pw-group ${g.kind ? 'multi' : ''}">${g.kind ? `<div class="pw-kind">${g.kind}</div>` : ''}${g.items.map(x => `
    <div class="pw-ex"><b>${x.label}</b><span><span class="pw-name">${esc(x.e.name)}</span><small>${esc(prescriptionLine(x.e))}</small>${x.e.notes ? `<small class="pw-note">${esc(x.e.notes)}</small>` : ''}</span></div>`).join('')}</div>`).join('');
}
