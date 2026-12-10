// ---------------------------------------------------------------------------
// Track3D client app: a client's own view of their plan and progress.
// Data comes from the client_portal() database function, which only returns
// what the client may see (no coach notes, prices or payments).
// ---------------------------------------------------------------------------
const Portal = {
  sb: null,
  data: null,
  lastLoad: 0,
  configured() {
    const c = window.APP_CONFIG || {};
    return !!(c.supabaseUrl && c.supabaseAnonKey && window.supabase);
  },
  init() {
    const c = window.APP_CONFIG;
    this.sb = window.supabase.createClient(c.supabaseUrl, c.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
  },
  async load() {
    const { data, error } = await this.sb.rpc('client_portal');
    if (error) throw error;
    this.data = data;
    this.lastLoad = Date.now();
    if (data) this.apply(data);
    return data;
  },
  /** Fills Store.state so the shared helpers (PRs, goals, habits…) work unchanged. */
  apply(p) {
    const c = {
      workouts: [], progress: [], checkins: [], habits: [], goals: [], mealPlan: [], gymPlan: {}, hue: 200,
      ...p.client,
    };
    // Entries logged here that the coach app hasn't merged yet
    (p.entries || []).forEach(e => applyEntry(c, e.kind, e.data));
    Store.state = {
      settings: { unit: p.trainer?.unit || 'kg', trainerName: p.trainer?.name || '', currency: '£' },
      clients: [c],
      sessions: (p.sessions || []).map(s => ({ ...s, clientId: c.id })),
    };
  },
  get client() { return Store.state?.clients[0]; },

  // ---------- Messages ----------
  messages: [],
  channel: null,
  async loadMessages() {
    try {
      const { data, error } = await this.sb.from('messages').select('id,client_id,sender,body,created_at,read_at').order('created_at', { ascending: false }).limit(500);
      if (error) throw error;
      this.messages = data.reverse();
    } catch (e) { console.info('Messages not available:', e.message || e); this.messages = []; }
  },
  unread() { return this.messages.filter(m => m.sender === 'trainer' && !m.read_at).length; },
  addMessage(m) {
    const i = this.messages.findIndex(x => x.id === m.id);
    if (i >= 0) { this.messages[i] = { ...this.messages[i], ...m }; return false; }
    this.messages.push(m);
    return true;
  },
  async send(body) {
    const temp = { id: 'tmp-' + uid(), sender: 'client', body, created_at: new Date().toISOString(), pending: true };
    this.messages.push(temp);
    const { data, error } = await this.sb.from('messages').insert({ owner: this.data.owner, client_id: this.client.id, sender: 'client', body })
      .select('id,client_id,sender,body,created_at,read_at').single();
    this.messages = this.messages.filter(m => m !== temp);
    if (error) throw new Error(/fetch|network/i.test(error.message) ? 'Not sent: no connection.' : error.message);
    this.addMessage(data);
  },
  async markRead() {
    const ids = this.messages.filter(m => m.sender === 'trainer' && !m.read_at).map(m => m.id);
    if (!ids.length) return;
    const now = new Date().toISOString();
    this.messages.forEach(m => { if (ids.includes(m.id)) m.read_at = now; });
    const { error } = await this.sb.from('messages').update({ read_at: now }).in('id', ids);
    if (error) console.warn(error);
  },
  listen(onChange) {
    if (this.channel || !this.sb.channel) return;
    this.channel = this.sb.channel('client-messages')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, ({ new: m }) => { if (this.addMessage(m)) onChange(m, 'new'); })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages' }, ({ new: m }) => { this.addMessage(m); onChange(m, 'update'); })
      .subscribe();
  },
};

const cui = { metric: 'weight', openWorkouts: new Set(), allPRs: false };

// ---------- Small UI helpers ----------
let toastTimer;
function toast(msg, error = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('error', error);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), error ? 4200 : 2400);
}
const coachName = () => (Store.settings.trainerName && Store.settings.trainerName !== 'Coach' ? Store.settings.trainerName : 'your coach');
const first = () => (Portal.client?.name || '').split(' ')[0] || 'there';
const upcoming = () => Store.sessions.filter(s => !s.done && s.date >= today()).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
const page = () => location.hash.replace(/^#\/?/, '').split('/')[0] || 'today';
function render({ scroll = true } = {}) {
  if (!Portal.client) return;
  const p = page();
  $$('.nav-item').forEach(a => a.classList.toggle('active', a.dataset.route === (p === 'sessions' ? 'today' : p)));
  const view = $('#view');
  view.classList.remove('view'); void view.offsetWidth; view.classList.add('view');
  view.innerHTML = ({ plan: pagePlan, progress: pageProgress, sessions: pageSessions, account: pageAccount, chat: pageChat }[p] || pageToday)();
  hydrateIcons(view);
  if (scroll) window.scrollTo({ top: 0 });
  requestAnimationFrame(() => $$('.bar > i[data-w], .goal-bar > i[data-w]', view).forEach(b => (b.style.width = b.dataset.w)));
  drawChart();
  if (p === 'chat') { scrollChatToEnd(); if (!document.hidden && Portal.unread()) Portal.markRead().then(updateChatBadge); }
  updateChatBadge();
}
window.addEventListener('hashchange', () => render());

// ---------------------------------------------------------------------------
// Chat with the coach
// ---------------------------------------------------------------------------
function updateChatBadge() { const n = Portal.unread(); $('#chatBadge').textContent = n ? (n > 99 ? '99+' : n) : ''; }
function pageChat() {
  return `
  <div class="chat-head">
    ${avatar({ name: coachName() === 'your coach' ? 'Coach' : coachName(), hue: 75 })}
    <div class="grow"><div class="title">${esc(coachName() === 'your coach' ? 'Your coach' : coachName())}</div><div class="sub">Your coach</div></div>
  </div>
  <div class="chat-thread" id="chatThread">${chatThreadHTML(Portal.messages, 'client', `Questions about your plan? Send ${coachName()} a message.`)}</div>
  ${chatComposerHTML('Message your coach…')}`;
}
function redrawThread(smooth = true) {
  const el = $('#chatThread');
  if (!el) return;
  el.innerHTML = chatThreadHTML(Portal.messages, 'client', `Questions about your plan? Send ${coachName()} a message.`);
  scrollChatToEnd(smooth);
}
document.addEventListener('submit', async e => {
  const form = e.target.closest('[data-chat-form]');
  if (!form) return;
  e.preventDefault();
  const box = form.elements.body, body = box.value.trim();
  if (!body) return;
  box.value = ''; box.style.height = '';
  const sending = Portal.send(body);
  redrawThread();
  try { await sending; } catch (err) { toast(err.message, true); if (!box.value) box.value = body; }
  redrawThread();
  box.focus();
});
function onMessageEvent(m, kind) {
  const onChat = page() === 'chat' && !document.hidden;
  if (kind === 'new' && m.sender === 'trainer') {
    if (onChat) Portal.markRead().then(updateChatBadge);
    else toast(`💬 ${coachName() === 'your coach' ? 'Your coach' : coachName()}: ${m.body.length > 60 ? m.body.slice(0, 60) + '…' : m.body}`);
  }
  if (page() === 'chat') redrawThread();
  else if (page() === 'today' && !$('#sheet').classList.contains('open')) render({ scroll: false });
  updateChatBadge();
}
setInterval(async () => {
  if (!Portal.client || document.hidden || page() !== 'chat') return;
  const before = Portal.messages.map(m => m.id + (m.read_at || '')).join();
  await Portal.loadMessages();
  if (Portal.messages.map(m => m.id + (m.read_at || '')).join() === before) return;
  redrawThread();
  if (Portal.unread()) Portal.markRead().then(updateChatBadge);
}, 20000);

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------
function pageToday() {
  const c = Portal.client, t = today();
  const plan = c.gymPlan[dayKey(t)] || { focus: 'Rest', notes: '' };
  const rest = !plan.focus || /^rest$/i.test(plan.focus);
  const next = upcoming()[0];
  const left = Portal.data.sessionsLeft;
  const h = new Date().getHours();
  const greet = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  const prs = prData(c).events.filter(e => e.date >= addDays(t, -30)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
  const goals = (c.goals || []).filter(g => !g.achievedAt);
  const habits = c.habits || [];
  const todays = workoutsForDay(c, t);
  return `
  <section class="hero">
    <div class="eyebrow">${fmtLong(t)}</div>
    <h1>${greet},<br><span class="accent">${esc(first())}</span></h1>
    <p>${todays.length ? `Today's workout: <b>${todays.map(p => esc(p.name)).join(' + ')}</b>. Beat last time!` : rest ? 'Rest day today. Recover well: walk, stretch, sleep.' : `Today's training: <b>${esc(plan.focus)}</b>.`}</p>
    ${next ? `<div class="next"><span class="dot"></span>Next session: ${relDay(next.date) === 'Today' ? 'today' : esc(fmtDay(next.date))} at ${esc(next.time)}</div>` : ''}
  </section>

  <div class="quick client-quick">
    <button class="btn btn-primary" data-act="log-workout">${icon('dumbbell')}Log workout</button>
    <button class="btn btn-secondary" data-act="log-checkin">${icon('smile')}Check in${checkinStatus(c).due ? '<span class="due-dot" aria-label="due"></span>' : ''}</button>
    <button class="btn btn-secondary" data-act="log-progress">${icon('ruler')}Measurements</button>
    <button class="btn btn-secondary" data-act="log-photo">${icon('camera')}Photo</button>
  </div>
  ${Portal.unread() ? `<a class="card due-card msg-card" href="#/chat">${icon('chat')}<span><b>${Portal.unread()} new message${Portal.unread() === 1 ? '' : 's'} from ${esc(coachName())}</b>Tap to read and reply</span></a>` : ''}
  ${checkinStatus(c).due ? `<div class="card due-card" data-act="log-checkin">${icon('smile')}<span><b>Weekly check-in due</b>${checkinStatus(c).last ? `Last one ${checkinStatus(c).days} days ago. ` : ''}Tell ${esc(coachName())} how your week went.</span></div>` : ''}

  ${todays.length ? `
  <div class="section-title">Today's workout${todays.length > 1 ? 's' : ''}</div>
  <div class="list">${todays.map(p => pwCardHTML(c, p, true)).join('')}</div>` : ''}

  ${!rest ? `
  <div class="section-title">Today's training</div>
  <div class="card today-plan"><div class="title">${esc(plan.focus)}</div>${plan.notes ? `<p>${esc(plan.notes)}</p>` : ''}
    ${c.workouts.some(w => w.date === t) ? `<p class="done-today">${icon('check')}Logged today. Nice work!</p>` : `<button class="btn btn-secondary btn-sm" data-act="log-workout" data-name="${esc(plan.focus)}" style="margin-top:12px">${icon('plus')}Log this workout</button>`}</div>` : ''}

  <div class="grid grid-md-2" style="gap:0 24px">
    <div>
      <div class="section-title">Sessions <a class="muted small" href="#/sessions" style="text-decoration:none">See all</a></div>
      <div class="card client-sessions">
        ${next ? `<div class="row-icon paid">${icon('calendar')}</div><div class="grow"><div class="title">${relDay(next.date) === 'Today' ? 'Today' : esc(fmtDay(next.date))} at ${esc(next.time)}</div><div class="sub">${esc(next.type || 'Session')} · ${next.duration || 60} min</div></div>`
          : `<div class="row-icon">${icon('calendar')}</div><div class="grow"><div class="title">No session booked</div><div class="sub">Ask ${esc(coachName())} to book your next one</div></div>`}
      </div>
      ${left != null ? `<p class="muted small" style="margin:10px 2px 0">${icon('ticket', 'inline-icon')}<b class="${left <= 0 ? 'neg' : left <= 2 ? 'warn-text' : ''}">${left <= 0 ? 'No sessions left' : `${left} session${left === 1 ? '' : 's'} left`}</b> on your package</p>` : ''}
    </div>
    <div>
      ${habits.length ? `
      <div class="section-title">Habits <span class="muted small">${habits.filter(x => (x.done || []).includes(t)).length}/${habits.length} today</span></div>
      <div class="list">${habits.map(x => { const st = habitStats(x); return `
        <button class="row habit-mini" data-act="tick-habit" data-id="${esc(x.id)}" aria-pressed="${st.today}"><div class="grow"><div class="title">${esc(x.name)}</div><div class="sub">${x.target ? esc(x.target) + ' · ' : ''}best ${st.best} days</div></div>
        <span class="streak ${st.cur ? 'on' : ''}">${icon('flame')}${st.cur}</span>
        <span class="check ${st.today ? 'on' : ''}" aria-label="${st.today ? 'Done today' : 'Tap when done today'}">${icon('check')}</span></button>`; }).join('')}</div>
      <p class="muted small" style="margin:8px 2px 0">Tap a habit when you've done it today.</p>` : ''}
    </div>
  </div>

  ${goals.length ? `
  <div class="section-title">Your goals</div>
  <div class="grid grid-md-2 goals">${goals.map(g => clientGoalCard(c, g)).join('')}</div>` : ''}

  ${prs.length ? `
  <div class="section-title">${icon('trophy', 'title-icon')}Recent personal bests</div>
  <div class="list">${prs.map(e => `
    <div class="row"><div class="row-icon paid">${icon('trophy')}</div>
      <div class="grow"><div class="title">${esc(e.name)}</div><div class="sub"><b class="pr-lift">${fmtLift(e)}</b> · ${relDay(e.date)}</div></div>
      ${prGain(e, e.prev) ? `<span class="chip accent">${prGain(e, e.prev)}</span>` : ''}</div>`).join('')}</div>` : ''}`;
}

function clientGoalCard(c, g) {
  const p = goalProgress(c, g), u = goalUnit(g);
  const daysLeft = g.deadline ? Math.round((toDate(g.deadline) - toDate(today())) / 86400000) : null;
  return `
  <div class="card goal-card ${g.achievedAt ? 'achieved' : ''}">
    <div class="goal-top"><b>${esc(goalTitle(g))}</b><span class="goal-pct">${Math.round(p.pct)}%</span></div>
    <div class="goal-vals"><span>${fmtVal(g.start)}</span><span class="goal-now">${p.cur == null ? '' : `Now ${fmtVal(p.cur)} ${u}`}</span><span>${fmtVal(g.target)} ${u}</span></div>
    <div class="goal-bar"><i data-w="${p.pct}%"></i>${[25, 50, 75].map(m => `<em class="${p.pct >= m ? 'hit' : ''}" style="left:${m}%"></em>`).join('')}</div>
    <div class="goal-status">${g.achievedAt ? `<span class="chip accent">🎯 Achieved ${fmtShort(g.achievedAt)}</span>`
      : p.cur == null ? '<span class="muted small">Starts tracking after your next check-in</span>'
      : `<span class="muted small"><b class="goal-left">${fmtVal(p.left)} ${u}</b> to go${daysLeft != null && daysLeft >= 0 ? ` · ${daysLeft < 14 ? daysLeft + ' days' : Math.round(daysLeft / 7) + ' weeks'} left` : ''}</span>`}</div>
  </div>`;
}

function pagePlan() {
  const c = Portal.client, tk = dayKey(today());
  const meals = [...(c.mealPlan || [])].sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  const kcal = meals.reduce((s, m) => s + (+m.calories || 0), 0), prot = meals.reduce((s, m) => s + (+m.protein || 0), 0);
  const pct = (v, t) => (t ? Math.min(100, (v / t) * 100) : 0) + '%';
  return `
  <div class="page-head"><div><div class="eyebrow">From ${esc(coachName())}</div><h1 class="page-title">Your plan</h1></div></div>
  ${activePrescribed(c).length ? `
  <div class="section-title" style="margin-top:0">Your workouts</div>
  <div class="list">${activePrescribed(c).map(p => pwCardHTML(c, p, false)).join('')}</div>` : ''}
  <div class="section-title" ${activePrescribed(c).length ? '' : 'style="margin-top:0"'}>Training week</div>
  <div class="week stagger">
    ${DAYS.map((d, i) => {
      const p = c.gymPlan[d] || { focus: 'Rest', notes: '' };
      const rest = !p.focus || /^rest$/i.test(p.focus);
      return `<div class="card day-card ${rest ? 'rest' : ''} ${d === tk ? 'today' : ''}" style="--i:${i};cursor:default">
        <div class="day-name">${d}${d === tk ? '<div style="font-size:10px">Today</div>' : ''}</div>
        <div style="flex:1;min-width:0"><div class="focus">${esc(p.focus || 'Rest')}</div>${p.notes ? `<div class="notes">${esc(p.notes)}</div>` : ''}</div>
      </div>`;
    }).join('')}
  </div>
  <div class="section-title">Meal plan</div>
  ${meals.length ? `
  <div class="macro-card">
    <div class="card macro"><div class="label">${icon('flame')}Calories</div><div class="top"><b>${fmtNum(kcal)}</b><span>/ ${fmtNum(c.calorieTarget || 0)} kcal</span></div><div class="bar"><i data-w="${pct(kcal, c.calorieTarget)}"></i></div></div>
    <div class="card macro"><div class="label">${icon('bolt')}Protein</div><div class="top"><b>${fmtNum(prot)} g</b><span>/ ${fmtNum(c.proteinTarget || 0)} g</span></div><div class="bar"><i data-w="${pct(prot, c.proteinTarget)}"></i></div></div>
  </div>
  <div class="list">${meals.map(m => `
    <div class="row meal" style="cursor:default"><div class="time">${esc(m.time || '')}</div>
      <div class="grow"><div class="title">${esc(m.name)}</div><div class="foods">${esc(m.foods || '')}</div>
        <span class="chip">${icon('flame')}${m.calories || 0} kcal</span> <span class="chip accent">${m.protein || 0} g protein</span></div></div>`).join('')}</div>`
  : empty('meal', 'No meal plan yet', `${esc(coachName())} hasn't added a meal plan.`)}`;
}

function pageProgress() {
  const c = Portal.client;
  const m = MEASUREMENTS.find(x => x.key === cui.metric) || MEASUREMENTS[0];
  const mUnit = m.unitKey === 'weight' ? unit() : m.unit;
  const pts = sortedProgress(c).filter(p => p[m.key] != null && p[m.key] !== '');
  const firstP = pts[0], lastP = pts[pts.length - 1];
  const diff = firstP && lastP ? lastP[m.key] - firstP[m.key] : 0;
  const { best, first: firstLift, events } = prData(c);
  const prs = new Set(events.map(e => `${e.workoutId}:${e.i}`));
  const board = [...best.entries()].sort((a, b) => b[1].date.localeCompare(a[1].date));
  const shown = cui.allPRs ? board : board.slice(0, 6);
  const workouts = [...c.workouts].sort((a, b) => b.date.localeCompare(a.date));
  const checkins = sortedCheckins(c).reverse().slice(0, 6);
  return `
  <div class="page-head"><div><div class="eyebrow">${c.workouts.length} workouts logged</div><h1 class="page-title">Progress</h1></div></div>
  <div class="metric-chips">${MEASUREMENTS.map(x => `<button class="${x.key === m.key ? 'active' : ''}" data-act="metric" data-metric="${x.key}">${x.label}</button>`).join('')}</div>
  <div class="card chart-card">
    ${pts.length ? `<div class="chart-summary">
      <div><b>${lastP[m.key]}</b><span>Now (${mUnit})</span></div>
      <div><b>${firstP[m.key]}</b><span>Start</span></div>
      <div><b class="${diff ? 'pos' : ''}">${diff > 0 ? '+' : ''}${diff.toFixed(1)}</b><span>Change</span></div></div>` : ''}
    <div class="chart-wrap" id="chart"></div>
  </div>
  ${board.length ? `
  <div class="section-title">${icon('trophy', 'title-icon')}Personal bests <span class="muted small">${board.length}</span></div>
  <div class="pr-grid">${shown.map(([k, r]) => { const f = firstLift.get(k), gain = f && f !== r ? prGain(r, f) : ''; return `
    <div class="card pr-card tappable" data-act="ex-history" data-name="${esc(r.name)}"><div class="pr-name">${esc(r.name)}</div><div class="pr-value">${fmtLift(r)}</div>
      <div class="pr-meta">${relDay(r.date)}${gain ? ` · <span class="pos">${gain}</span> since first` : ''}</div></div>`; }).join('')}</div>
  ${board.length > 6 ? `<button class="btn btn-ghost btn-block btn-sm" data-act="toggle-prs" style="margin-top:6px">${cui.allPRs ? 'Show fewer' : `Show all ${board.length}`}</button>` : ''}` : ''}
  <div class="section-title">Workouts</div>
  <div class="list">
    ${workouts.length ? workouts.slice(0, 30).map(w => {
      const d = toDate(w.date), open = cui.openWorkouts.has(w.id);
      const n = w.exercises.filter((_, j) => prs.has(`${w.id}:${j}`)).length;
      return `
      <div class="card workout ${open ? 'open' : ''}">
        <div class="workout-head" data-act="toggle-workout" data-id="${w.id}">
          <div class="workout-date"><b>${d.getDate()}</b><span>${d.toLocaleDateString(undefined, { month: 'short' })}</span></div>
          <div class="grow" style="flex:1;min-width:0"><div class="title" style="font-weight:800">${esc(w.name)}${n ? ` <span class="chip accent pr-chip">${icon('trophy')}${n} PR${n > 1 ? 's' : ''}</span>` : ''}</div>
            <div class="sub muted small">${w.exercises.length} exercises · ${relDay(w.date)}</div></div>
          <span class="toggle">${icon('down')}</span>
        </div>
        <div class="workout-body"><div>
          <table class="ex-table"><thead><tr><th>Exercise</th><th>Sets</th><th>Reps</th><th>Weight</th></tr></thead>
          <tbody>${w.exercises.map((e, j) => `<tr data-act="ex-history" data-name="${esc(e.name)}" class="tappable"><td>${esc(e.name)}${prs.has(`${w.id}:${j}`) ? ` <span class="pr-badge">${icon('trophy')}PR</span>` : ''}${exDetailHTML(e)}</td><td>${e.sets}</td><td>${repsCell(e)}</td><td>${weightCell(e)}</td></tr>`).join('')}</tbody></table>
          ${w.notes || w.voiceNote || w.source === 'client' ? `<div class="workout-foot"><span class="muted small">${w.notes ? esc(w.notes) : ''}${w.voiceNote ? `<span class="voice-note">${icon('mic')}“${esc(w.voiceNote)}”</span>` : ''}</span>
            ${w.source === 'client' ? `<span style="display:flex"><button class="icon-btn plain" style="color:var(--muted)" data-act="repeat-workout" data-id="${esc(w.id)}" aria-label="Log again" title="Log again">${icon('refresh')}</button>
            <button class="icon-btn plain" data-act="remove" data-type="workout" data-id="${esc(w.id)}" aria-label="Delete workout">${icon('trash')}</button></span>`
            : `<button class="icon-btn plain" style="color:var(--muted)" data-act="repeat-workout" data-id="${esc(w.id)}" aria-label="Log again" title="Log again">${icon('refresh')}</button>`}</div>`
          : `<div class="workout-foot"><span></span><button class="icon-btn plain" style="color:var(--muted)" data-act="repeat-workout" data-id="${esc(w.id)}" aria-label="Log again" title="Log again">${icon('refresh')}</button></div>`}
        </div></div>
      </div>`;
    }).join('') : empty('dumbbell', 'No workouts yet', 'Your workouts will show up here.')}
  </div>
  ${checkins.length ? `
  <div class="section-title">Weekly check-ins</div>
  <div class="list">${checkins.map(ci => { const w = wellbeing(ci); return `
    <div class="card checkin-card"><div class="checkin-head"><div><div class="title">${fmtLong(ci.date)}</div><div class="sub muted small">${relDay(ci.date)}</div></div>
      ${w != null ? `<span class="score-pill ${scoreClass(w)}">${w.toFixed(1)}</span>` : ''}</div>
      ${ci.wins ? `<div class="ci-note"><b>Wins</b>${esc(ci.wins)}</div>` : ''}${ci.struggles ? `<div class="ci-note"><b>Struggles</b>${esc(ci.struggles)}</div>` : ''}</div>`; }).join('')}</div>` : ''}`;
}

function drawChart() {
  const el = $('#chart'); if (!el || !Portal.client) return;
  const m = MEASUREMENTS.find(x => x.key === cui.metric) || MEASUREMENTS[0];
  const pts = sortedProgress(Portal.client).filter(p => p[m.key] != null && p[m.key] !== '').map(p => ({ date: p.date, value: +p[m.key] }));
  renderLineChart(el, pts, { unit: m.unitKey === 'weight' ? unit() : m.unit, emptyText: 'Your progress chart appears after two check-ins.' });
}
let resizeTimer;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(drawChart, 150); });

function pageSessions() {
  const list = upcoming(), left = Portal.data.sessionsLeft;
  return `
  <div class="page-head"><div><div class="eyebrow">With ${esc(coachName())}</div><h1 class="page-title">Sessions</h1></div>
    ${list.length ? `<button class="btn btn-secondary btn-sm" data-act="ics">${icon('calendar')}Add to calendar</button>` : ''}</div>
  ${left != null ? `
  <div class="card macro" style="margin-bottom:18px"><div class="label">${icon('ticket')}Sessions left on your package</div>
    <div class="top"><b class="${left <= 0 ? 'neg' : ''}">${Math.max(0, left)}</b><span>${left <= 0 ? `Talk to ${esc(coachName())} about your next package` : ''}</span></div></div>` : ''}
  <div class="list">
    ${list.length ? list.map(s => `
      <div class="row" style="cursor:default"><div class="time-pill">${esc(s.time)}</div>
        <div class="grow"><div class="title">${relDay(s.date) === 'Today' || relDay(s.date) === 'Tomorrow' ? relDay(s.date) : esc(fmtLong(s.date))}</div>
          <div class="sub">${esc(s.type || 'Session')} · ${s.duration || 60} min</div></div></div>`).join('')
    : empty('calendar', 'No sessions booked', `${esc(coachName())} will book your next session.`)}
  </div>`;
}

function pageAccount() {
  const c = Portal.client, t = today();
  const ws = c.workouts || [];
  const month = ws.filter(w => w.date.slice(0, 7) === t.slice(0, 7)).length;
  // Weeks in a row with at least one workout (this week counts if it has one)
  const weeks = new Set(ws.map(w => weekStart(w.date)));
  let streak = 0, wk = weekStart(t);
  if (!weeks.has(wk)) wk = addDays(wk, -7);
  while (weeks.has(wk)) { streak++; wk = addDays(wk, -7); }
  const prog = sortedProgress(c).filter(p => p.weight != null);
  const w0 = prog[0]?.weight, w1 = prog[prog.length - 1]?.weight;
  const { best, events } = prData(c);
  const since = c.startDate || [...ws].sort((a, b) => a.date.localeCompare(b.date))[0]?.date;
  const stat = (v, l) => `<div class="card stat"><div class="value">${v}</div><div class="label">${l}</div></div>`;
  return `
  <div class="profile-card card">
    ${avatar({ name: c.name, hue: c.hue ?? 200 }, 'lg')}
    <div class="grow"><h1 class="page-title" style="margin:0">${esc(c.name)}</h1>
      ${c.goal ? `<div class="muted">${icon('target', 'inline-icon')}${esc(c.goal)}</div>` : ''}
      <div class="muted small">${since ? `Training since ${fmtShort(since)} · ` : ''}Coach: ${esc(coachName())}</div></div>
  </div>
  <div class="grid grid-4" style="margin-top:14px">
    ${stat(ws.length, 'Workouts')}
    ${stat(month, 'This month')}
    ${stat(streak, `Week${streak === 1 ? '' : 's'} in a row`)}
    ${stat(events.length, 'PRs set')}
  </div>
  ${w1 != null ? `<div class="card macro" style="margin-top:12px"><div class="label">${icon('trend')}Body weight</div>
    <div class="top"><b>${w1} ${unit()}</b><span>${w0 != null && w0 !== w1 ? `${w1 - w0 > 0 ? '+' : ''}${(w1 - w0).toFixed(1)} ${unit()} since you started` : ''}</span></div></div>` : ''}
  ${best.size ? `
  <div class="section-title">Your best lifts</div>
  <div class="list">${[...best.values()].sort((a, b) => b.weight - a.weight).slice(0, 5).map(r => `
    <div class="row tappable" data-act="ex-history" data-name="${esc(r.name)}"><div class="row-icon paid">${icon('trophy')}</div>
      <div class="grow"><div class="title">${esc(r.name)}</div><div class="sub">${fmtLift(r)} · ${relDay(r.date)}</div></div>${icon('chevron')}</div>`).join('')}</div>` : ''}
  <div class="section-title">Account</div>
  <p class="muted small" style="margin:-4px 2px 12px;overflow-wrap:anywhere">Signed in as ${esc(Portal.user?.email || '')}</p>
  <div class="settings-group">
    <form class="card" data-form="password">
      <div class="field"><label for="newPassword">Change password (at least 8 characters)</label>
        <input id="newPassword" name="password" type="password" minlength="8" autocomplete="new-password" required></div>
      <button class="btn btn-secondary btn-block" type="submit">Save new password</button>
    </form>
    <div class="card setting">
      <div class="grow"><div class="title">Add to your home screen</div><div class="sub">iPhone: tap Share, then “Add to Home Screen”. Android: tap ⋮, then “Install app”.</div></div>
    </div>
    <div class="card setting">
      <div class="grow"><div class="title">Sign out</div><div class="sub">You can sign in again with your email and password.</div></div>
      <button class="btn btn-secondary btn-sm" data-act="sign-out">Sign out</button>
    </div>
  </div>
  <p class="muted small">Your coach sees everything here, plus their own notes. Questions about your plan? Ask ${esc(coachName())}.</p>`;
}

// ---------------------------------------------------------------------------
// Calendar file for upcoming sessions
// ---------------------------------------------------------------------------
function exportIcs() {
  const pad = n => String(n).padStart(2, '0');
  const stamp = s => s.date.replace(/-/g, '') + 'T' + (s.time || '00:00').replace(':', '') + '00';
  const now = new Date();
  const utc = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}00Z`;
  const ev = upcoming().map(s => ['BEGIN:VEVENT', `UID:${s.id}@track3d-client`, `DTSTAMP:${utc}`, `DTSTART:${stamp(s)}`, `DURATION:PT${s.duration || 60}M`,
    `SUMMARY:PT session${s.type ? ` (${s.type.replace(/[,;\\]/g, ' ')})` : ''}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT60M', 'DESCRIPTION:PT session in 1 hour', 'END:VALARM', 'END:VEVENT'].join('\r\n'));
  const text = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Track3D//Client//EN', ...ev, 'END:VCALENDAR'].join('\r\n') + '\r\n';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/calendar' }));
  a.download = 'track3d-sessions.ics';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('Open the file to add your sessions to your calendar');
}

// ---------------------------------------------------------------------------
// Prescribed workouts from the coach
// ---------------------------------------------------------------------------
function pwCardHTML(c, p, compact) {
  const done = c.workouts.find(w => w.prescribedId === p.id && w.date === today());
  return `<div class="card pw-card">
    <div class="pw-head">
      <div class="grow"><div class="title">${esc(p.name)}</div><div class="sub muted small">${esc(scheduleText(p))} · ${p.exercises.length} exercise${p.exercises.length === 1 ? '' : 's'}</div></div>
      ${done ? `<span class="chip accent">${icon('check')}Done today</span>` : ''}
    </div>
    ${p.notes ? `<div class="rec-coach">${icon('edit')}${esc(p.notes)}</div>` : ''}
    <div class="pw-preview">${pwPreviewHTML(p)}</div>
    <div class="pw-buttons">
      <button class="btn ${done ? 'btn-secondary' : 'btn-primary'} btn-sm" data-act="start-pw" data-id="${esc(p.id)}">${icon('dumbbell')}${done ? 'Record again' : 'Start workout'}</button>
      ${compact ? '' : `<button class="btn btn-ghost btn-sm" data-act="pw-last" data-id="${esc(p.id)}">${icon('trend')}Last time</button>`}
    </div>
  </div>`;
}

function startPrescribed(p) {
  const c = Portal.client;
  openSheet({
    title: p.name,
    wide: true,
    html: recorderHTML(c, p),
    onSubmit: async (d, form) => {
      Voice.stop();
      const w = readRecorder(form, p);
      if (!w.exercises.length) { toast('Fill in at least one set', true); return false; }
      if (!w.prescribedId) delete w.prescribedId;
      await logEntry('workout', w);
      const prs = prData(Portal.client).events.filter(e => e.workoutId === w.id);
      toast(prs.length === 1 ? `🏆 New PR! ${prs[0].name} ${fmtLift(prs[0])}` : prs.length > 1 ? `🏆 ${prs.length} new PRs! ${prs.map(e => e.name).join(', ')}` : 'Workout recorded 💪 Your coach will see it.');
      cui.openWorkouts.add(w.id);
      render({ scroll: false });
    },
  });
}

/** What you did last time on each exercise of a workout, with today's target. */
function lastTimeSheet(p) {
  const c = Portal.client;
  openSheet({
    title: `${p.name}: last time`,
    html: `<div class="list">${exerciseGroups(p.exercises).flatMap(g => g.items).map(x => {
      const last = lastPerformance(c, x.e.name), tip = progressionTip(c, x.e);
      return `<div class="row tappable" data-act="ex-history" data-name="${esc(x.e.name)}"><span class="rec-label">${x.label}</span>
        <div class="grow"><div class="title">${esc(x.e.name)}</div>
          <div class="sub">${last ? `${esc(relDay(last.date))}: <b>${esc(setsText(last.e) || '—')}</b>` : 'Not done yet'}</div>
          ${tip ? `<span class="chip accent" style="margin-top:6px">${icon('trend')}${esc(tip)}</span>` : ''}</div></div>`;
    }).join('')}</div>`,
  });
}

/** One exercise over time: chart + every session. */
function exerciseHistorySheet(name) {
  const c = Portal.client, hist = exerciseHistory(c, name);
  if (!hist.length) return;
  const timed = isTimed(hist[0].e), dt = trackOf(hist[0].e) === 'dt';
  const byDate = new Map();
  [...hist].reverse().forEach(h => {
    const v = timed ? +h.e.time || null : +h.e.weight || +h.e.reps || null;
    if (v == null) return;
    const prev = byDate.get(h.date);
    byDate.set(h.date, prev == null ? v : dt ? Math.min(prev, v) : Math.max(prev, v));
  });
  const pts = [...byDate].map(([date, value]) => ({ date, value }));
  const yUnit = timed ? 's' : hist.some(h => +h.e.weight) ? unit() : 'reps';
  openSheet({
    title: hist[0].e.name,
    html: `<p class="muted small" style="margin:0 0 8px">${timed ? (dt ? 'Best (fastest) time each session' : 'Best time each session') : yUnit === 'reps' ? 'Most reps each session' : 'Heaviest set each session'}</p>
      <div class="chart-wrap" id="exChart" style="height:200px"></div>
      <div class="section-title">Sessions <span class="muted small">${hist.length}</span></div>
      <div class="list">${hist.slice(0, 20).map(h => `<div class="row"><div class="grow"><div class="title">${esc(fmtLong(h.date))}</div>
        <div class="sub">${esc(setsText(h.e) || `${h.e.sets} × ${repsCell(h.e)} · ${weightCell(h.e)}`)}${h.e.notes ? ` · “${esc(h.e.notes)}”` : ''}</div></div></div>`).join('')}</div>`,
  });
  requestAnimationFrame(() => renderLineChart($('#exChart'), pts, { unit: yUnit, emptyText: 'The chart appears after two sessions.' }));
}

// ---------------------------------------------------------------------------
// Logging: entries go to the coach's inbox (client_log) and show here at once
// ---------------------------------------------------------------------------
async function logEntry(kind, data) {
  const { error } = await Portal.sb.rpc('client_log', { p_kind: kind, p_data: data });
  if (error) throw new Error(/fetch|network/i.test(error.message) ? 'No connection. Try again when you’re back online.' : error.message);
  applyEntry(Portal.client, kind, data);
  (Portal.data.entries ||= []).push({ kind, data });
}

let habitBusy = false;
async function tickHabit(id) {
  const h = Portal.client.habits.find(x => x.id === id);
  if (!h || habitBusy) return;
  const t = today(), done = !(h.done || []).includes(t);
  const entry = { id: uid(), habitId: id, date: t, done };
  habitBusy = true;
  applyEntry(Portal.client, 'habit', entry); // show it straight away
  render({ scroll: false });
  try {
    const { error } = await Portal.sb.rpc('client_log', { p_kind: 'habit', p_data: entry });
    if (error) throw error;
    (Portal.data.entries ||= []).push({ kind: 'habit', data: entry });
    if (done) {
      const st = habitStats(h);
      toast(st.cur >= 3 ? `🔥 ${st.cur}-day streak!` : `${h.name}: done ✓`);
    }
  } catch {
    applyEntry(Portal.client, 'habit', { ...entry, done: !done });
    render({ scroll: false });
    toast('Couldn’t save that. Check your connection.', true);
  } finally { habitBusy = false; }
}

function removeEntry(type, id) {
  confirmSheet('Delete this workout?', 'It will be removed for you and your coach.', 'Delete', async () => {
    await logEntry('remove', { id: uid(), type, target: id });
    toast('Deleted');
    render({ scroll: false });
  });
}

// ---------- Sheets ----------
let sheetSubmit = null, sheetBusy = false;
function openSheet({ title, html, onSubmit, wide = false }) {
  $('#sheetTitle').textContent = title;
  const body = $('#sheetBody');
  body.innerHTML = html;
  body.scrollTop = 0;
  hydrateIcons(body);
  sheetSubmit = onSubmit || null;
  $('#sheet').classList.toggle('wide', wide);
  $('#sheet').classList.add('open');
  $('#sheetBackdrop').classList.add('open');
  document.body.style.overflow = 'hidden';
}
function closeSheet() {
  Voice.stop();
  $('#sheet').classList.remove('open');
  $('#sheetBackdrop').classList.remove('open');
  document.body.style.overflow = '';
  sheetSubmit = null;
}
$('#sheetBackdrop').addEventListener('click', closeSheet);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
$('#sheetBody').addEventListener('submit', async e => {
  e.preventDefault();
  if (!sheetSubmit || sheetBusy) return;
  const form = e.target, handler = sheetSubmit, btn = form.querySelector('[type=submit]');
  sheetBusy = true;
  if (btn) { btn.disabled = true; btn.classList.add('loading'); }
  try {
    if ((await handler(Object.fromEntries(new FormData(form)), form)) !== false && sheetSubmit === handler) closeSheet();
  } catch (err) {
    console.error(err);
    toast(err.message || 'Something went wrong. Check your connection.', true);
  } finally {
    sheetBusy = false;
    if (btn) { btn.disabled = false; btn.classList.remove('loading'); }
  }
});
function confirmSheet(title, message, label, onYes) {
  openSheet({
    title,
    html: `<form><p class="muted" style="margin:0 0 18px">${esc(message)}</p>
      <div class="sheet-actions"><button type="button" class="btn btn-secondary" data-act="close-sheet">Cancel</button><button class="btn btn-danger" type="submit">${esc(label)}</button></div></form>`,
    onSubmit: onYes,
  });
}

// ---------- Workout form (with voice) ----------
const myExercises = () => {
  const seen = new Map();
  [...Portal.client.workouts.flatMap(w => w.exercises), ...EXERCISE_LIBRARY].forEach(e => { const k = e.name.toLowerCase(); if (!seen.has(k)) seen.set(k, e.name); });
  return [...seen.values()];
};
function readExercises(form) {
  const fd = new FormData(form);
  const [n, s, r, w] = ['ex_name', 'ex_sets', 'ex_reps', 'ex_weight'].map(k => fd.getAll(k));
  return n.map((name, i) => ({ name: name.trim(), sets: num(s[i]) ?? 0, reps: num(r[i]) ?? 0, weight: num(w[i]) ?? 0 })).filter(e => e.name);
}
function exerciseRow(e = {}) {
  return `<div class="exercise-row">
    <input class="input" name="ex_name" list="exerciseList" placeholder="Exercise" value="${esc(e.name)}" autocomplete="off">
    <input class="input" name="ex_sets" type="number" inputmode="numeric" min="0" placeholder="3" value="${e.sets ?? ''}">
    <input class="input" name="ex_reps" type="number" inputmode="numeric" min="0" placeholder="10" value="${e.reps ?? ''}">
    <input class="input" name="ex_weight" type="number" inputmode="decimal" min="0" step="0.5" placeholder="0" value="${e.weight ?? ''}">
    <button type="button" class="icon-btn plain" style="width:36px;height:36px" data-act="remove-exercise" aria-label="Remove exercise">${icon('x')}</button>
  </div>`;
}
function fillFromVoice(quiet = false) {
  const text = ($('#voiceText')?.value || '').trim();
  if (!text) { if (!quiet) toast('Say or type your sets first', true); return 0; }
  const found = Voice.parse(text, { names: myExercises(), unit: unit() });
  if (!found.length) { toast('Couldn’t find any exercises in that. Try “squats 4 by 8 at 100”.', true); return 0; }
  const rows = $('#exerciseRows');
  const rowKey = r => ['ex_name', 'ex_sets', 'ex_reps', 'ex_weight'].map(n => r.querySelector(`[name=${n}]`).value.trim().toLowerCase()).join('|');
  const filled = new Set($$('.exercise-row', rows).filter(r => r.querySelector('[name=ex_name]').value.trim()).map(rowKey));
  const added = [];
  found.forEach(e => {
    const key = [e.name.toLowerCase(), e.sets, e.reps, e.weight].join('|');
    if (filled.has(key)) return;
    filled.add(key);
    const emptyRow = $$('.exercise-row', rows).find(r => !r.querySelector('[name=ex_name]').value.trim());
    const tmp = document.createElement('div');
    tmp.innerHTML = exerciseRow(e);
    const row = tmp.firstElementChild;
    if (emptyRow) emptyRow.replaceWith(row); else rows.appendChild(row);
    added.push(row);
  });
  hydrateIcons(rows);
  added.forEach(r => r.classList.add('flash'));
  if (added.length) toast(`Added ${added.length} exercise${added.length === 1 ? '' : 's'}. Check them before saving.`);
  else if (!quiet) toast('Those exercises are already filled in');
  return added.length;
}
function voiceToggle() {
  const btn = $('[data-act=voice-toggle]'), box = $('#voiceText'), status = $('#voiceStatus');
  if (!btn || !box) return;
  if (!Voice.supported) { box.focus(); toast('Use your keyboard’s microphone key to dictate into the box, then tap “Fill in exercises”'); return; }
  if (Voice.listening()) { Voice.stop(); return; }
  const before = box.value.trim();
  const ok = Voice.start({
    onText: (fin, interim) => {
      box.value = [before, fin].filter(Boolean).join(', ');
      status.textContent = interim ? `Hearing: “${interim}”` : 'Listening…';
    },
    onEnd: err => {
      btn.classList.remove('recording');
      btn.querySelector('span').textContent = 'Speak your sets';
      if (err === 'not-allowed' || err === 'service-not-allowed') { status.textContent = ''; toast('Microphone blocked. Allow it for this site in your browser settings.', true); return; }
      if (err === 'no-speech') { status.textContent = 'Didn’t hear anything. Tap the mic to try again.'; return; }
      if (err === 'network') { status.textContent = ''; toast('Voice needs an internet connection', true); return; }
      status.textContent = '';
      if (box.value.trim() !== before) fillFromVoice(true);
    },
  });
  if (!ok) { toast('Couldn’t start the microphone', true); return; }
  btn.classList.add('recording');
  btn.querySelector('span').textContent = 'Stop';
  status.textContent = 'Listening…';
}

function workoutForm(prefill = {}) {
  const c = Portal.client;
  const recent = [...new Map([...c.workouts].sort((a, b) => b.date.localeCompare(a.date)).map(w => [w.name.toLowerCase(), w])).values()].slice(0, 4);
  const exs = prefill.exercises?.length ? prefill.exercises : [{}, {}, {}];
  openSheet({
    title: 'Log workout',
    wide: true,
    html: `<form>
      <datalist id="exerciseList">${myExercises().map(n => `<option value="${esc(n)}">`).join('')}</datalist>
      <div class="field-row">
        <div class="field"><label>Workout name</label><input name="name" value="${esc(prefill.name || '')}" placeholder="e.g. Legs" required></div>
        <div class="field"><label>Date</label><input name="date" type="date" value="${today()}" max="${today()}" required></div>
      </div>
      ${!prefill.exercises && recent.length ? `<div class="pick-label">${icon('refresh')}Repeat a recent workout</div>
      <div class="chips-pick">${recent.map(w => `<button type="button" data-act="repeat-workout" data-id="${esc(w.id)}">${esc(w.name)}</button>`).join('')}</div>`
      : !prefill.name ? `<div class="chips-pick">${['Legs', 'Upper body', 'Push', 'Pull', 'Full body', 'Cardio'].map(f => `<button type="button" data-act="pick-name" data-val="${f}">${f}</button>`).join('')}</div>` : ''}
      <div class="voice-box">
        <div class="voice-top">
          <button type="button" class="btn ${Voice.supported ? 'btn-primary' : 'btn-secondary'} voice-btn" data-act="voice-toggle">${icon('mic')}<span>${Voice.supported ? 'Speak your sets' : 'Voice not available here'}</span></button>
          <span class="muted small voice-hint">${Voice.supported ? 'e.g. “Squats 4 by 8 at 60 kilos, then lunges 3 sets of 10”' : 'Tap the box and use your keyboard’s 🎤 dictation instead'}</span>
        </div>
        <textarea name="voiceNote" id="voiceText" rows="2" placeholder="What you say appears here. You can also type it, then tap “Fill in exercises”."></textarea>
        <div class="voice-foot"><span class="muted small" id="voiceStatus"></span>
          <button type="button" class="btn btn-secondary btn-sm" data-act="voice-parse">${icon('check')}Fill in exercises</button></div>
      </div>
      <div class="exercise-head"><span>Exercise</span><span>Sets</span><span>Reps</span><span>${unit()}</span><span></span></div>
      <div id="exerciseRows">${exs.map(exerciseRow).join('')}</div>
      <button type="button" class="btn btn-secondary btn-block btn-sm" data-act="add-exercise" style="margin:4px 0 16px">${icon('plus')}Add exercise</button>
      <div class="field"><label>Notes for your coach</label><input name="notes" placeholder="How did it feel?"></div>
      <div class="sheet-actions"><button class="btn btn-primary" type="submit">${icon('check')}Save workout</button></div>
    </form>`,
    onSubmit: async (d, form) => {
      const exercises = readExercises(form);
      if (!exercises.length) { toast('Add at least one exercise', true); return false; }
      Voice.stop();
      const w = { id: uid(), date: d.date, name: d.name.trim(), notes: d.notes.trim(), exercises };
      if (d.voiceNote?.trim()) w.voiceNote = d.voiceNote.trim();
      await logEntry('workout', w);
      const prs = prData(Portal.client).events.filter(e => e.workoutId === w.id);
      toast(prs.length === 1 ? `🏆 New PR! ${prs[0].name} ${fmtLift(prs[0])}` : prs.length > 1 ? `🏆 ${prs.length} new PRs! ${prs.map(e => e.name).join(', ')}` : 'Workout logged 💪');
      cui.openWorkouts.add(w.id);
      render({ scroll: false });
    },
  });
}

// ---------- Check-in, measurements, photo ----------
function checkinForm() {
  const rate = r => `
    <div class="rate-field">
      <div class="rate-top"><label>${r.label}</label><span class="muted small">1 ${r.low} · 5 ${r.high}</span></div>
      <div class="rate">${[1, 2, 3, 4, 5].map(n => `<label><input type="radio" name="${r.key}" value="${n}"><span>${n}</span></label>`).join('')}</div>
    </div>`;
  openSheet({
    title: 'Weekly check-in',
    html: `<form>
      <p class="muted" style="margin:0 0 14px">How was your week? ${esc(coachName())} will see this.</p>
      <div class="field-row">
        <div class="field"><label>Date</label><input name="date" type="date" value="${today()}" max="${today()}" required></div>
        <div class="field"><label>Weight (${unit()}, optional)</label><input name="weight" type="number" step="0.1" min="0" inputmode="decimal"></div>
      </div>
      ${RATINGS.map(rate).join('')}
      <div class="field"><label>Wins this week</label><textarea name="wins" placeholder="e.g. Hit my protein every day"></textarea></div>
      <div class="field"><label>Struggles</label><textarea name="struggles" placeholder="e.g. Late nights at work"></textarea></div>
      <div class="sheet-actions"><button class="btn btn-primary" type="submit">${icon('send')}Send check-in</button></div>
    </form>`,
    onSubmit: async d => {
      const ci = { id: uid(), date: d.date, weight: num(d.weight), wins: d.wins.trim(), struggles: d.struggles.trim() };
      RATINGS.forEach(r => { ci[r.key] = num(d[r.key]); });
      if (RATINGS.every(r => ci[r.key] == null) && !ci.wins && !ci.struggles && ci.weight == null) { toast('Fill in at least one rating', true); return false; }
      await logEntry('checkin', ci);
      toast(`Check-in sent to ${coachName()} ✓`);
      render({ scroll: false });
    },
  });
}

function progressForm() {
  const last = sortedProgress(Portal.client).pop() || {};
  openSheet({
    title: 'Add measurements',
    html: `<form>
      <div class="field"><label>Date</label><input name="date" type="date" value="${today()}" max="${today()}" required></div>
      <div class="field-row">
        ${MEASUREMENTS.map(m => `<div class="field"><label>${m.label} (${m.unitKey === 'weight' ? unit() : m.unit})</label>
          <input name="${m.key}" type="number" step="0.1" min="0" inputmode="decimal" placeholder="${last[m.key] ?? ''}"></div>`).join('')}
      </div>
      <p class="muted small" style="margin-top:-4px">Fill in whatever you measured. Grey numbers are your last measurements.</p>
      <div class="sheet-actions"><button class="btn btn-primary" type="submit">${icon('check')}Save measurements</button></div>
    </form>`,
    onSubmit: async d => {
      const p = { id: uid(), date: d.date };
      MEASUREMENTS.forEach(m => { p[m.key] = num(d[m.key]); });
      if (MEASUREMENTS.every(m => p[m.key] == null)) { toast('Enter at least one measurement', true); return false; }
      await logEntry('progress', p);
      toast('Measurements saved');
      render({ scroll: false });
    },
  });
}

function photoForm() {
  openSheet({
    title: 'Progress photo',
    html: `<form>
      <p class="muted" style="margin:0 0 14px">Your photo goes privately to ${esc(coachName())} to track your progress. Only your coach can see it.</p>
      <label class="photo-drop" for="clientPhoto"><span class="preview" id="photoPreview">${icon('camera')}<span>Take or choose a photo</span></span></label>
      <input id="clientPhoto" name="file" type="file" accept="image/*" hidden required>
      <div class="field-row" style="margin-top:14px">
        <div class="field"><label>Date</label><input name="date" type="date" value="${today()}" max="${today()}" required></div>
        <div class="field"><label>Note (optional)</label><input name="note" placeholder="e.g. Front, week 6" maxlength="200"></div>
      </div>
      <div class="sheet-actions"><button class="btn btn-primary" type="submit">${icon('send')}Send photo</button></div>
    </form>`,
    onSubmit: async (d, form) => {
      const file = form.elements.file.files[0];
      if (!file) { toast('Choose a photo first', true); return false; }
      const dataUrl = await readImage(file, 1200, 0.8);
      const blob = await (await fetch(dataUrl)).blob();
      const id = uid(), path = `${Portal.data.photoFolder}/c-${id}.jpg`;
      const { error } = await Portal.sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
      if (error) throw new Error('Photo upload failed: ' + error.message);
      await logEntry('photo', { id, date: d.date, path, note: d.note.trim() });
      toast(`Photo sent to ${coachName()} ✓`);
    },
  });
  $('#clientPhoto').addEventListener('change', async e => {
    const f = e.target.files[0];
    if (!f) return;
    try { $('#photoPreview').innerHTML = `<img src="${await readImage(f, 600, 0.7)}" alt="" style="max-height:220px">`; }
    catch { toast('Could not read that image', true); }
  });
}

// ---------------------------------------------------------------------------
// Interactions
// ---------------------------------------------------------------------------
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  e.preventDefault();
  const a = el.dataset.act;
  if (a === 'metric') { cui.metric = el.dataset.metric; render({ scroll: false }); }
  if (a === 'toggle-prs') { cui.allPRs = !cui.allPRs; render({ scroll: false }); }
  if (a === 'toggle-workout') {
    const card = el.closest('.workout');
    card.classList.toggle('open');
    card.classList.contains('open') ? cui.openWorkouts.add(el.dataset.id) : cui.openWorkouts.delete(el.dataset.id);
  }
  if (a === 'ics') exportIcs();
  if (a === 'close-sheet') closeSheet();
  if (a === 'start-pw') { const p = activePrescribed(Portal.client).find(x => x.id === el.dataset.id); if (p) startPrescribed(p); }
  if (a === 'pw-last') { const p = activePrescribed(Portal.client).find(x => x.id === el.dataset.id); if (p) lastTimeSheet(p); }
  if (a === 'ex-history') exerciseHistorySheet(el.dataset.name);
  if (a === 'log-workout') workoutForm({ name: el.dataset.name });
  if (a === 'repeat-workout') { const w = Portal.client.workouts.find(x => x.id === el.dataset.id); if (w) workoutForm({ name: w.name, exercises: w.exercises }); }
  if (a === 'log-checkin') checkinForm();
  if (a === 'log-progress') progressForm();
  if (a === 'log-photo') photoForm();
  if (a === 'tick-habit') tickHabit(el.dataset.id);
  if (a === 'remove') removeEntry(el.dataset.type, el.dataset.id);
  if (a === 'add-exercise') { $('#exerciseRows').insertAdjacentHTML('beforeend', exerciseRow()); hydrateIcons($('#exerciseRows')); $$('#exerciseRows [name=ex_name]').pop().focus(); }
  if (a === 'remove-exercise') { const rows = $$('#exerciseRows .exercise-row'); rows.length > 1 ? el.closest('.exercise-row').remove() : rows[0].querySelectorAll('input').forEach(i => (i.value = '')); }
  if (a === 'pick-name') { const f = $('#sheetBody form'); f.elements.name.value = el.dataset.val; $$('[data-act=pick-name]').forEach(b => b.classList.toggle('on', b === el)); }
  if (a === 'voice-toggle') voiceToggle();
  if (a === 'voice-parse') fillFromVoice();
  if (a === 'sign-out') await Portal.sb.auth.signOut();
  if (a === 'show') Screens.show(el.dataset.screen);
  if (a === 'retry') boot();
});

document.addEventListener('submit', async e => {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  const d = Object.fromEntries(new FormData(form));
  const btn = form.querySelector('[type=submit]');
  btn.disabled = true; btn.classList.add('loading');
  try {
    const mode = form.dataset.form;
    if (mode === 'signin') {
      const { data, error } = await Portal.sb.auth.signInWithPassword({ email: d.email.trim(), password: d.password });
      if (error) return Screens.show('signin', error.message === 'Invalid login credentials' ? 'Wrong email or password.' : error.message);
      return enter(data.user);
    }
    if (mode === 'setup' || mode === 'password') {
      const { error } = await Portal.sb.auth.updateUser({ password: d.password });
      if (error) { if (mode === 'setup') return Screens.show('setup', error.message); toast(error.message, true); return; }
      if (mode === 'password') { form.reset(); toast('Password changed'); return; }
      await Portal.sb.rpc('client_joined');
      return enter((await Portal.sb.auth.getUser()).data.user, true);
    }
  } catch (err) {
    toast(err.message || 'Something went wrong. Check your connection.', true);
  } finally {
    btn.disabled = false; btn.classList.remove('loading');
  }
});

// Pick up changes from the coach when the app comes back into view
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !Portal.client || Date.now() - Portal.lastLoad < 30000) return;
  try { const [d] = await Promise.all([Portal.load(), Portal.loadMessages()]); if (d) render({ scroll: false }); } catch (err) { console.warn(err); }
});

// ---------------------------------------------------------------------------
// Sign-in screens
// ---------------------------------------------------------------------------
const Screens = {
  show(mode, message = '') {
    document.body.classList.add('signed-out');
    const el = $('#auth');
    el.hidden = false;
    const brand = `<div class="auth-brand"><span class="brand-mark"></span><span>Track<b>3D</b></span></div>`;
    const err = message ? `<div class="auth-error" role="alert">${esc(message)}</div>` : '';
    const screens = {
      loading: `<div class="auth-card center">${brand}<div class="spinner"></div><p class="muted">${esc(message)}</p></div>`,
      setupMissing: `<div class="auth-card">${brand}<h1>Not available</h1><p class="muted">This app hasn't been connected yet. Ask your coach.</p></div>`,
      signin: `<form class="auth-card" data-form="signin">${brand}
        <h1>Welcome</h1><p class="muted">Sign in to see your plan and progress.</p>${err}
        <div class="field"><label for="authEmail">Email</label><input id="authEmail" name="email" type="email" autocomplete="username" required></div>
        <div class="field"><label for="authPassword">Password</label><input id="authPassword" name="password" type="password" autocomplete="current-password" required></div>
        <button class="btn btn-primary btn-block" type="submit">Sign in</button>
        <p class="muted small" style="margin:14px 0 0;text-align:center">Forgotten your password? Ask your coach for a new sign-in link.</p></form>`,
      setup: `<form class="auth-card" data-form="setup">${brand}
        <h1>Welcome${Portal.client ? `, ${esc(first())}` : ''}!</h1><p class="muted">Choose a password so you can sign in again any time.</p>${err}
        <div class="field"><label for="authPassword">Password (at least 8 characters)</label><input id="authPassword" name="password" type="password" minlength="8" autocomplete="new-password" required></div>
        <button class="btn btn-primary btn-block" type="submit">Save and continue</button></form>`,
      linkExpired: `<div class="auth-card">${brand}<h1>That link has expired</h1>
        <p class="muted">Sign-in links only work once and for a limited time. Ask your coach to send a new one, or sign in with your password.</p>${err}
        <button class="btn btn-primary btn-block" data-act="show" data-screen="signin">Sign in with password</button></div>`,
      notClient: `<div class="auth-card">${brand}<h1>No client account</h1>
        <p class="muted">This login isn't linked to a client right now. If you're a coach, open the coach app instead.</p>
        <a class="btn btn-primary btn-block" href="index.html">Open the coach app</a>
        <button class="btn btn-ghost btn-block" data-act="sign-out">Sign out</button></div>`,
      failed: `<div class="auth-card">${brand}<h1>Couldn't load your plan</h1><p class="muted">Check your internet connection and try again.</p>${err}
        <button class="btn btn-primary btn-block" data-act="retry">Try again</button>
        <button class="btn btn-ghost btn-block" data-act="sign-out">Sign out</button></div>`,
    };
    el.innerHTML = screens[mode];
    hydrateIcons(el);
    if (matchMedia('(min-width: 700px)').matches) el.querySelector('input')?.focus();
  },
  hide() {
    document.body.classList.remove('signed-out');
    $('#auth').hidden = true;
  },
};

async function enter(user, justJoined = false) {
  Portal.user = user;
  Screens.show('loading', 'Loading your plan…');
  let data;
  try { [data] = await Promise.all([Portal.load(), Portal.loadMessages()]); } catch (e) { console.error(e); return Screens.show('failed', e.message || String(e)); }
  if (!data) return Screens.show('notClient');
  if (!data.joined) return Screens.show('setup');
  Screens.hide();
  hydrateIcons(document);
  if (!location.hash || !['today', 'plan', 'progress', 'sessions', 'account', 'chat'].includes(page())) history.replaceState(null, '', '#/today');
  render();
  Portal.listen(onMessageEvent);
  if (justJoined) toast(`You're all set, ${first()}! 💪`);
}

async function boot() {
  if (!Portal.configured()) return Screens.show('setupMissing');
  Portal.sb || Portal.init();
  const params = new URLSearchParams(location.hash.replace(/^#/, ''));
  const linkError = params.get('error_description');
  Portal.sb.auth.onAuthStateChange(event => {
    if (event === 'SIGNED_OUT') { Store.state = null; Portal.data = null; Portal.messages = []; if (Portal.channel) { Portal.sb.removeChannel(Portal.channel); Portal.channel = null; } history.replaceState(null, '', location.pathname); Screens.show('signin'); }
  });
  Screens.show('loading', 'Loading…');
  const { data: { session } } = await Portal.sb.auth.getSession();
  if (/access_token|error_description/.test(location.hash)) history.replaceState(null, '', location.pathname + '#/today');
  if (session) return enter(session.user);
  if (linkError) return Screens.show('linkExpired', linkError.replace(/\+/g, ' '));
  Screens.show('signin');
}

hydrateIcons(document);
boot();
