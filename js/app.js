// ---------------------------------------------------------------------------
// Track3D: UI, routing and interactions
// ---------------------------------------------------------------------------
// UI state that isn't saved
const ui = {
  clientTab: 'workouts',
  lastClientId: null,
  metric: 'weight',
  scheduleDay: today(),
  photoSel: [],
  openWorkouts: new Set(),
  allPRs: false,
  libTab: 'templates',
  libSearch: '',
  libCat: 'All',
  bizMonth: today().slice(0, 7),
  search: '',
  navigated: false,
};

// ---------- Reminders ----------
const DEFAULT_REMINDER = 'Hi {name}, just a reminder of your {type} session {when} at {time}. See you then! {trainer}';
const NOTIFY_KEY = 'track3d-notify';            // per device: notifications on/off
const NOTIFIED_KEY = 'track3d-notified';        // per device: sessions already notified
const reminderLead = () => +Store.settings.reminderLead || 30;
const reminderTemplate = () => Store.settings.reminderMessage || DEFAULT_REMINDER;
const sessionStart = s => new Date(`${s.date}T${s.time || '00:00'}:00`);
function whenText(iso) {
  const r = relDay(iso);
  return r === 'Today' ? 'today' : r === 'Tomorrow' ? 'tomorrow' : `on ${toDate(iso).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}`;
}
function reminderText(s) {
  const c = Store.client(s.clientId);
  return reminderTemplate()
    .replaceAll('{name}', c.name.split(' ')[0])
    .replaceAll('{type}', (s.type || 'PT').replace(/ session$/i, ''))
    .replaceAll('{when}', whenText(s.date))
    .replaceAll('{time}', s.time)
    .replaceAll('{trainer}', Store.settings.trainerName && Store.settings.trainerName !== 'Coach' ? `– ${Store.settings.trainerName}` : '')
    .replace(/\s+$/, '');
}
const isUpcoming = s => !s.done && sessionStart(s) > new Date();
const notifyOn = () => localStorage.getItem(NOTIFY_KEY) === '1';
const systemAlerts = () => 'Notification' in window && Notification.permission === 'granted';

/** While the app is open: alert before each session starts (once per session on this device). */
function checkSessionAlerts() {
  if (!Store.state || !notifyOn()) return;
  let done;
  try { done = new Set(JSON.parse(localStorage.getItem(NOTIFIED_KEY) || '[]')); } catch { done = new Set(); }
  const now = Date.now(), lead = reminderLead() * 60000;
  Store.sessions.forEach(s => {
    const c = Store.client(s.clientId), start = sessionStart(s).getTime();
    if (!c || s.done || done.has(s.id) || start < now || start - now > lead) return;
    done.add(s.id);
    const mins = Math.max(1, Math.round((start - now) / 60000));
    const body = `${c.name} · ${s.type || 'Session'} at ${s.time} (in ${mins} min)`;
    if (systemAlerts()) { try { new Notification('Session starting soon', { body, icon: 'icon.svg', tag: s.id }); } catch { /* some mobile browsers only allow service-worker notifications */ } }
    toast(`⏰ ${body}`);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 8000);
  });
  localStorage.setItem(NOTIFIED_KEY, JSON.stringify([...done].slice(-200)));
}
setInterval(checkSessionAlerts, 30000);

function icsText(sessions) {
  const pad = n => String(n).padStart(2, '0');
  const stamp = d => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
  const escIcs = t => String(t).replace(/([,;\\])/g, '\\$1').replace(/\n/g, '\\n');
  const now = new Date();
  const utc = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}00Z`;
  const events = sessions.map(s => {
    const c = Store.client(s.clientId);
    return ['BEGIN:VEVENT', `UID:${s.id}@track3d`, `DTSTAMP:${utc}`, `DTSTART:${stamp(sessionStart(s))}`, `DURATION:PT${s.duration || 60}M`,
      `SUMMARY:${escIcs(`PT: ${c.name}${s.type ? ` (${s.type})` : ''}`)}`,
      `DESCRIPTION:${escIcs(`Booked in Track3D${c.phone ? `. Client phone: ${c.phone}` : ''}`)}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `TRIGGER:-PT${reminderLead()}M`, `DESCRIPTION:${escIcs(`${c.name} at ${s.time}`)}`, 'END:VALARM', 'END:VEVENT'].join('\r\n');
  });
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Track3D//Sessions//EN', 'CALSCALE:GREGORIAN', ...events, 'END:VCALENDAR'].join('\r\n') + '\r\n';
}
function downloadFile(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- Packages & payments ----------
function billingChips(c) {
  const b = billing(c);
  if (!b.active) return '';
  let out = '';
  if (b.left <= 0) out += `<span class="chip danger">${icon('ticket')}No sessions left</span>`;
  else if (b.left <= 2) out += `<span class="chip warn">${icon('ticket')}${b.left} left</span>`;
  if (b.owed > 0) out += `<span class="chip danger">${icon('wallet')}Owes ${money(b.owed)}</span>`;
  return out;
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
function route() {
  const [page = 'home', id] = location.hash.replace(/^#\/?/, '').split('/');
  return { page: page || 'home', id };
}

function render({ scroll = true, quiet = false } = {}) {
  if (!Store.state) return; // not signed in yet
  const { page, id } = route();
  const view = $('#view');
  $$('.nav-item').forEach(a => a.classList.toggle('active', a.dataset.route === (page === 'client' ? 'clients' : page === 'chat' ? 'messages' : matchMedia('(min-width: 900px)').matches ? page : page === 'library' ? 'settings' : page === 'business' ? 'home' : page)));

  let html;
  switch (page) {
    case 'clients': html = pageClients(); break;
    case 'client': {
      const c = Store.client(id);
      if (!c) { location.hash = '#/clients'; return; }
      if (ui.lastClientId !== id) { ui.lastClientId = id; ui.clientTab = 'workouts'; ui.photoSel = []; ui.openWorkouts.clear(); }
      html = pageClient(c);
      break;
    }
    case 'schedule': html = pageSchedule(); break;
    case 'settings': html = pageSettings(); break;
    case 'library': html = pageLibrary(); break;
    case 'business': html = pageBusiness(); break;
    case 'messages': html = pageMessages(); break;
    case 'chat': {
      const c = Store.client(id);
      if (!c) { location.hash = '#/messages'; return; }
      html = pageChat(c);
      break;
    }
    default: html = pageHome();
  }

  view.classList.toggle('quiet', quiet);
  if (!quiet) { view.classList.remove('view'); void view.offsetWidth; view.classList.add('view'); }
  view.innerHTML = html;
  hydrateIcons(view);
  if (scroll) window.scrollTo({ top: 0 });
  afterRender(view);
}
const refresh = () => render({ scroll: false, quiet: true });

function afterRender(root) {
  // Count-up numbers
  $$('[data-count]', root).forEach(el => {
    const target = +el.dataset.count, dur = 900, t0 = performance.now();
    const step = t => {
      const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3);
      el.textContent = fmtNum(target * e);
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  // Progress bars
  requestAnimationFrame(() => $$('.bar > i[data-w], .goal-bar > i[data-w], .mini-bar > i[data-w]', root).forEach(b => (b.style.width = b.dataset.w)));
  // Photos stored in the cloud
  Cloud.resolveImages(root);
  // Tabs + chart
  moveTabIndicator();
  drawChart();
  drawWellChart();
  drawRevenueChart();
  updateChatBadge();
  if (route().page === 'chat') {
    scrollChatToEnd();
    if (!document.hidden && Cloud.unread(route().id)) Cloud.markRead(route().id).then(updateChatBadge);
  }
}

window.addEventListener('hashchange', () => { ui.navigated = true; closeSheet(); render(); });

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------
function pageHome() {
  const t = today();
  const todays = sessionsOn(t);
  const remaining = todays.filter(s => !s.done);
  const next = remaining[0];
  const week = workoutsThisWeek();
  const vol = week.reduce((s, w) => s + volume(w), 0);
  const h = new Date().getHours();
  const greet = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  const recent = Store.clients.flatMap(c => c.workouts.map(w => ({ ...w, client: c })))
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);

  const stat = (ic, value, label, i) =>
    `<div class="card stat" style="--i:${i}"><div class="stat-icon">${icon(ic)}</div><div class="value" data-count="${value}">0</div><div class="label">${label}</div></div>`;

  return `
  <section class="hero">
    <div class="eyebrow">${fmtLong(t)}</div>
    <h1>${greet},<br><span class="accent">${esc(Store.settings.trainerName || 'Coach')}</span></h1>
    <p>${todays.length
      ? `You have <b>${todays.length}</b> session${todays.length > 1 ? 's' : ''} today${remaining.length < todays.length ? `, ${remaining.length} still to go` : ''}. Let's get to work.`
      : 'No sessions booked today. A good day to plan programmes and check in with clients.'}</p>
    ${next ? `<div class="next"><span class="dot"></span>Next up: ${esc(Store.client(next.clientId).name)} at ${next.time}</div>` : ''}
  </section>

  <div class="quick">
    <button class="btn btn-primary" data-action="add-client">${icon('plus')}Add client</button>
    <button class="btn btn-secondary" data-action="log-workout">${icon('dumbbell')}Log workout</button>
  </div>
  ${homeMessages()}

  <div class="section-title">This week</div>
  <div class="grid grid-4 stagger">
    ${stat('users', Store.clients.length, 'Active clients', 0)}
    ${stat('dumbbell', week.length, 'Workouts this week', 1)}
    ${stat('calendar', todays.length, 'Sessions today', 2)}
    ${stat('bolt', vol, `Volume lifted (${unit()})`, 3)}
  </div>

  ${homeBusinessCard()}
  ${homeReminders()}
  ${homePRs()}

  <div class="grid grid-md-2" style="gap:0 24px">
    <div>
      <div class="section-title">Today's sessions <a href="#/schedule">Schedule</a></div>
      <div class="list stagger">
        ${todays.length ? todays.map((s, i) => sessionRow(s, i)).join('')
          : empty('calendar', 'Nothing booked today', `<div style="margin-top:12px"><button class="btn btn-secondary btn-sm" data-action="add-session">${icon('plus')}Book a session</button></div>`)}
      </div>
    </div>
    <div>
      <div class="section-title">Recent workouts</div>
      <div class="list stagger">
        ${recent.length ? recent.map((w, i) => `
          <a class="row" href="#/client/${w.client.id}" style="--i:${i}">
            ${avatar(w.client, 'sm')}
            <div class="grow"><div class="title">${esc(w.name)}</div><div class="sub">${esc(w.client.name)} · ${relDay(w.date)}</div></div>
            <span class="chip">${w.exercises.length} ex</span>
          </a>`).join('') : empty('dumbbell', 'No workouts yet', 'Logged workouts will show up here.')}
      </div>
    </div>
  </div>`;
}

function homeMessages() {
  const n = Cloud.unread();
  if (!n) return '';
  const from = [...new Set(Cloud.messages.filter(m => m.sender === 'client' && !m.read_at).map(m => m.client_id))].map(id => Store.client(id)).filter(Boolean);
  const href = from.length === 1 ? `#/chat/${from[0].id}` : '#/messages';
  return `<a class="card due-card msg-card" href="${href}">${icon('chat')}<span><b>${n} unread message${n === 1 ? '' : 's'}</b>From ${esc(from.map(c => c.name.split(' ')[0]).join(', '))}</span></a>`;
}

function homeBusinessCard() {
  const m = monthStats(today().slice(0, 7));
  return `
  <a class="card biz-card" href="#/business">
    <div class="biz-card-head"><span>${icon('chart')}Business this month</span><span class="chev">${icon('chevron')}</span></div>
    <div class="biz-card-stats">
      <div><b>${money(m.revenue)}</b><span>Received</span></div>
      <div><b>${m.sessions}</b><span>Sessions done</span></div>
      <div><b class="${m.owedNow > 0 ? 'neg' : ''}">${money(m.owedNow)}</b><span>Owed to you</span></div>
    </div>
  </a>`;
}

function homeReminders() {
  const list = sessionsOn(addDays(today(), 1)).filter(s => !s.done);
  if (!list.length) return '';
  const left = list.filter(s => !s.reminded).length;
  return `
  <div class="section-title">${icon('bell', 'title-icon')}Tomorrow's reminders <span class="muted small">${left ? `${left} to send` : 'All sent ✓'}</span></div>
  <div class="list stagger">${list.map((s, i) => sessionRow(s, i)).join('')}</div>`;
}

function homePRs() {
  const start = weekStart();
  const prs = Store.clients.flatMap(c => prData(c).events.filter(e => e.date >= start).map(e => ({ ...e, client: c })))
    .sort((a, b) => b.date.localeCompare(a.date));
  if (!prs.length) return '';
  const shown = prs.slice(0, 5);
  return `
  <div class="section-title">${icon('trophy', 'title-icon')}PRs this week <span class="muted small">${prs.length} new</span></div>
  <div class="list stagger">
    ${shown.map((e, i) => `
      <a class="row" href="#/client/${e.client.id}" style="--i:${i}">
        ${avatar(e.client, 'sm')}
        <div class="grow"><div class="title">${esc(e.name)}</div><div class="sub"><b class="pr-lift">${fmtLift(e)}</b> · ${esc(e.client.name)} · ${relDay(e.date)}</div></div>
        ${prGain(e, e.prev) ? `<span class="chip accent">${icon('trophy')}${prGain(e, e.prev)}</span>` : `<span class="chip accent">${icon('trophy')}PR</span>`}
      </a>`).join('')}
  </div>`;
}

function sessionRow(s, i = 0, withDelete = false) {
  const c = Store.client(s.clientId);
  return `
  <div class="row session-row ${s.done ? 'done' : ''}" data-action="open-client" data-id="${c.id}" style="--i:${i}">
    <div class="time-pill">${esc(s.time)}</div>
    ${avatar(c, 'sm')}
    <div class="grow"><div class="title">${esc(c.name)}</div><div class="sub">${esc(s.type || 'Session')} · ${s.duration || 60} min${s.reminded ? ' · <span class="accent">Reminded ✓</span>' : ''}</div></div>
    ${isUpcoming(s) ? `<button class="icon-btn plain bell ${s.reminded ? 'sent' : ''}" data-action="remind" data-id="${s.id}" aria-label="Send reminder to ${esc(c.name)}" title="Send reminder">${icon('bell')}</button>` : ''}
    ${withDelete ? `<button class="icon-btn plain" data-action="delete-session" data-id="${s.id}" aria-label="Delete session">${icon('trash')}</button>` : ''}
    <button class="check ${s.done ? 'on' : ''}" data-action="toggle-session" data-id="${s.id}" aria-label="Mark done">${icon('check')}</button>
  </div>`;
}

function pageClients() {
  return `
  <div class="page-head">
    <div><div class="eyebrow">${Store.clients.length} client${Store.clients.length === 1 ? '' : 's'}</div><h1 class="page-title">Clients</h1></div>
    <button class="btn btn-primary btn-sm" data-action="add-client">${icon('plus')}Add</button>
  </div>
  <div class="search">${icon('search')}<input class="input" id="clientSearch" type="search" placeholder="Search clients or goals" value="${esc(ui.search)}" autocomplete="off"></div>
  <div class="grid grid-md-2 stagger" id="clientList">${clientListHTML()}</div>`;
}

function clientListHTML() {
  const q = ui.search.trim().toLowerCase();
  const list = Store.clients
    .filter(c => !q || c.name.toLowerCase().includes(q) || (c.goal || '').toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (!Store.clients.length) return empty('users', 'No clients yet', 'Tap “Add” to create your first client.');
  if (!list.length) return empty('search', 'No matches', `Nothing found for “${esc(ui.search)}”.`);
  return list.map((c, i) => {
    const ns = nextSession(c.id);
    const last = [...c.workouts].sort((a, b) => b.date.localeCompare(a.date))[0];
    return `
    <a class="row client-card" href="#/client/${c.id}" style="--i:${i}">
      ${avatar(c)}
      <div class="grow">
        <div class="title">${esc(c.name)}</div>
        <div class="goal">${icon('target')}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.goal || 'No goal set')}</span></div>
        ${(() => { const g = activeGoal(c); if (!g) return ''; const p = goalProgress(c, g); return `<div class="mini-goal"><div class="mini-bar"><i data-w="${p.pct}%"></i></div><span>${esc(goalTitle(g))} ${Math.round(p.pct)}%</span></div>`; })()}
        <div class="meta">
          ${ns ? `<span class="chip accent">${icon('clock')}${relDay(ns.date) === 'Today' ? 'Today' : fmtDay(ns.date)} ${ns.time}</span>` : ''}
          ${last ? `<span class="chip">Last: ${relDay(last.date)}</span>` : '<span class="chip">No workouts yet</span>'}
          ${checkinStatus(c).due ? `<span class="chip warn">${icon('smile')}Check-in due</span>` : ''}
          ${billingChips(c)}
        </div>
      </div>
      <span class="chev">${icon('chevron')}</span>
    </a>`;
  }).join('');
}

// ---------- Client profile ----------
const TABS = [
  ['workouts', 'Workouts'], ['checkins', 'Check-ins'], ['habits', 'Habits'], ['progress', 'Progress'], ['photos', 'Photos'], ['meals', 'Meal plan'], ['gym', 'Gym plan'], ['billing', 'Payments'],
];

function pageClient(c) {
  const prog = sortedProgress(c).filter(p => p.weight != null);
  const cur = prog[prog.length - 1], first = prog[0];
  const change = cur && first ? cur.weight - first.weight : null;
  const ns = nextSession(c.id);
  return `
  <div class="profile-top">
    <button class="icon-btn" data-action="back" aria-label="Back">${icon('back')}</button>
    <button class="icon-btn" data-action="edit-client" data-id="${c.id}" aria-label="Edit client">${icon('edit')}</button>
  </div>
  <div class="profile-head">
    ${avatar(c, 'xl')}
    <div style="min-width:0">
      <h1>${esc(c.name)}</h1>
      <div class="goal">${icon('target')}${esc(c.goal || 'No goal set')}</div>
      <div class="profile-chips">
        ${c.phone ? `<a class="chip" href="tel:${esc(c.phone)}">${icon('phone')}${esc(c.phone)}</a>` : ''}
        ${clientAppChip(c)}
        ${Cloud.accounts.get(c.id) ? `<a class="chip app-chip" href="#/chat/${c.id}">${icon('chat')}Message${Cloud.unread(c.id) ? ` <span class="unread-count" style="min-width:18px;height:18px;font-size:11px">${Cloud.unread(c.id)}</span>` : ''}</a>` : ''}
      </div>
    </div>
  </div>
  <div class="profile-stats">
    <div class="card"><div class="value">${cur ? `${cur.weight}<small class="muted" style="font-size:13px"> ${unit()}</small>` : '–'}</div>
      <div class="label">${change != null && prog.length > 1 ? `<span class="pos">${change > 0 ? '+' : ''}${change.toFixed(1)}</span> since start` : 'Weight'}</div></div>
    <div class="card"><div class="value">${c.workouts.length}</div><div class="label">Workouts</div></div>
    <div class="card"><div class="value" style="font-size:17px;line-height:1.6">${ns ? `${relDay(ns.date) === 'Today' ? 'Today' : fmtDay(ns.date).split(',')[0]}` : '–'}</div><div class="label">${ns ? `Next session ${ns.time}` : 'No session booked'}</div></div>
  </div>
  ${goalsSection(c)}
  <div class="tabs"><div class="tabs-inner" id="tabs">
    <span class="tab-indicator"></span>
    ${TABS.map(([k, l]) => `<button class="tab ${ui.clientTab === k ? 'active' : ''}" data-action="tab" data-tab="${k}">${l}</button>`).join('')}
  </div></div>
  <div id="tabPanel" class="tab-panel">${tabHTML(c)}</div>`;
}

function goalsSection(c) {
  const goals = [...(c.goals || [])].sort((a, b) => (a.achievedAt ? 1 : 0) - (b.achievedAt ? 1 : 0));
  if (!goals.length) return `
    <button class="card goal-empty" data-action="add-goal" data-id="${c.id}">${icon('target')}<span><b>Set a measurable goal</b>Progress updates by itself from measurements and lifts</span>${icon('plus')}</button>`;
  return `
  <div class="section-title" style="margin-top:0">Goals <button class="link" data-action="add-goal" data-id="${c.id}">${icon('plus', 'link-icon')}Add</button></div>
  <div class="grid grid-md-2 goals">${goals.map(g => goalCard(c, g)).join('')}</div>`;
}
function goalCard(c, g) {
  const p = goalProgress(c, g), u = goalUnit(g);
  const daysLeft = g.deadline ? Math.round((toDate(g.deadline) - toDate(today())) / 86400000) : null;
  const status = g.achievedAt ? `<span class="chip accent">🎯 Achieved ${fmtShort(g.achievedAt)}</span>`
    : p.cur == null ? `<span class="muted small">${g.type === 'lift' ? `Log ${esc(g.exercise)} to start tracking` : 'Add a measurement to start tracking'}</span>`
    : `<span class="muted small"><b class="goal-left">${fmtVal(p.left)} ${u}</b> to go${daysLeft != null ? ` · ${daysLeft >= 0 ? `${daysLeft < 14 ? daysLeft + ' days' : Math.round(daysLeft / 7) + ' weeks'} left` : '<span class="neg">past target date</span>'}` : ''}</span>`;
  return `
  <button class="card goal-card ${g.achievedAt ? 'achieved' : ''}" data-action="edit-goal" data-id="${g.id}">
    <div class="goal-top"><b>${esc(goalTitle(g))}</b><span class="goal-pct">${Math.round(p.pct)}%</span></div>
    <div class="goal-vals"><span>${fmtVal(g.start)}</span><span class="goal-now">${p.cur == null ? '' : `Now ${fmtVal(p.cur)} ${u}`}</span><span>${fmtVal(g.target)} ${u}</span></div>
    <div class="goal-bar"><i data-w="${p.pct}%"></i>${[25, 50, 75].map(m => `<em class="${p.pct >= m ? 'hit' : ''}" style="left:${m}%"></em>`).join('')}</div>
    <div class="goal-status">${status}</div>
  </button>`;
}

function tabHTML(c) {
  switch (ui.clientTab) {
    case 'progress': return progressTab(c);
    case 'photos': return photosTab(c);
    case 'meals': return mealsTab(c);
    case 'gym': return gymTab(c);
    case 'billing': return billingTab(c);
    case 'checkins': return checkinsTab(c);
    case 'habits': return habitsTab(c);
    default: return workoutsTab(c);
  }
}

function moveTabIndicator() {
  const tabs = $('#tabs'); if (!tabs) return;
  const active = $('.tab.active', tabs), ind = $('.tab-indicator', tabs);
  if (!active) return;
  ind.style.left = active.offsetLeft + 'px';
  ind.style.width = active.offsetWidth + 'px';
  const target = active.offsetLeft - (tabs.clientWidth - active.offsetWidth) / 2;
  tabs.scrollTo({ left: target, behavior: 'smooth' });
}

function switchTab(tab) {
  ui.clientTab = tab;
  const c = Store.client(route().id);
  $('#view').classList.remove('quiet');
  $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  moveTabIndicator();
  const panel = $('#tabPanel');
  panel.style.animation = 'none'; void panel.offsetWidth; panel.style.animation = '';
  panel.innerHTML = tabHTML(c);
  hydrateIcons(panel);
  afterRender(panel);
}

function refreshTab() {
  const c = Store.client(route().id);
  const panel = $('#tabPanel');
  if (!c || !panel) return refresh();
  panel.innerHTML = tabHTML(c);
  $('#view').classList.add('quiet');
  afterRender(panel);
}

// --- Workouts tab
const fromApp = x => (x.source === 'client' ? ` <span class="chip app-badge" title="Logged by the client in their app">${icon('phoneApp')}From app</span>` : '');
function workoutsTab(c) {
  const list = [...c.workouts].sort((a, b) => b.date.localeCompare(a.date));
  const prs = new Set(prData(c).events.map(e => `${e.workoutId}:${e.i}`));
  return `
  <button class="btn btn-primary btn-block" data-action="log-workout" data-id="${c.id}">${icon('plus')}Log workout</button>
  <div class="section-title">History <span class="muted small">${list.length} logged</span></div>
  <div class="list stagger">
    ${list.length ? list.map((w, i) => {
      const d = toDate(w.date), open = ui.openWorkouts.has(w.id);
      const prCount = w.exercises.filter((_, j) => prs.has(`${w.id}:${j}`)).length;
      return `
      <div class="card workout ${open ? 'open' : ''}" style="--i:${Math.min(i, 8)}">
        <div class="workout-head" data-action="toggle-workout" data-id="${w.id}">
          <div class="workout-date"><b>${d.getDate()}</b><span>${d.toLocaleDateString(undefined, { month: 'short' })}</span></div>
          <div class="grow" style="flex:1;min-width:0">
            <div class="title" style="font-weight:800">${esc(w.name)}${prCount ? ` <span class="chip accent pr-chip">${icon('trophy')}${prCount} PR${prCount > 1 ? 's' : ''}</span>` : ''}${fromApp(w)}</div>
            <div class="sub muted small">${w.exercises.length} exercises · ${fmtNum(volume(w))} ${unit()} volume · ${relDay(w.date)}</div>
          </div>
          <span class="toggle">${icon('down')}</span>
        </div>
        <div class="workout-body"><div>
          <table class="ex-table">
            <thead><tr><th>Exercise</th><th>Sets</th><th>Reps</th><th>Weight</th></tr></thead>
            <tbody>${w.exercises.map((e, j) => `<tr><td>${esc(e.name)}${prs.has(`${w.id}:${j}`) ? ` <span class="pr-badge" title="Personal best">${icon('trophy')}PR</span>` : ''}${exDetailHTML(e)}</td><td>${e.sets}</td><td>${repsCell(e)}</td><td>${weightCell(e)}</td></tr>`).join('')}</tbody>
          </table>
          <div class="workout-foot">
            <span class="muted small">${w.notes ? esc(w.notes) : fmtLong(w.date)}${w.voiceNote ? `<span class="voice-note">${icon('mic')}“${esc(w.voiceNote)}”</span>` : ''}</span>
            <span style="display:flex">
              <button class="icon-btn plain" style="color:var(--muted)" data-action="workout-to-template" data-id="${w.id}" aria-label="Save as template" title="Save as template">${icon('bookmark')}</button>
              <button class="icon-btn plain" style="color:var(--muted)" data-action="repeat-workout" data-id="${w.id}" aria-label="Repeat workout" title="Log again">${icon('refresh')}</button>
              <button class="icon-btn plain" data-action="delete-workout" data-id="${w.id}" aria-label="Delete workout">${icon('trash')}</button>
            </span>
          </div>
        </div></div>
      </div>`;
    }).join('') : empty('dumbbell', 'No workouts logged', 'Log the first session to start tracking.')}
  </div>`;
}

// --- Progress tab
function metricUnit(m) { return m.unitKey === 'weight' ? unit() : m.unit; }
function progressTab(c) {
  const m = MEASUREMENTS.find(x => x.key === ui.metric) || MEASUREMENTS[0];
  const pts = sortedProgress(c).filter(p => p[m.key] != null && p[m.key] !== '');
  const first = pts[0], last = pts[pts.length - 1];
  const diff = first && last ? last[m.key] - first[m.key] : 0;
  const rows = sortedProgress(c).reverse();
  return `
  <button class="btn btn-primary btn-block" data-action="add-checkin" data-id="${c.id}">${icon('plus')}Add measurements</button>
  <div class="section-title">Trends</div>
  <div class="metric-chips">
    ${MEASUREMENTS.map(x => `<button class="${x.key === m.key ? 'active' : ''}" data-action="metric" data-metric="${x.key}">${x.label}</button>`).join('')}
  </div>
  <div class="card chart-card">
    ${pts.length ? `
    <div class="chart-summary">
      <div><b>${last[m.key]}</b><span>Current (${metricUnit(m)})</span></div>
      <div><b>${first[m.key]}</b><span>Start</span></div>
      <div><b class="${diff ? 'pos' : ''}">${diff > 0 ? '+' : ''}${diff.toFixed(1)}</b><span>Change</span></div>
    </div>` : ''}
    <div class="chart-wrap" id="chart"></div>
  </div>
  ${prBoard(c)}
  <div class="section-title">Measurements <span class="muted small">${rows.length}</span></div>
  ${rows.length ? `
  <div class="card" style="padding:6px 10px">
    <div class="table-scroll"><table class="history-table">
      <thead><tr><th>Date</th>${MEASUREMENTS.map(x => `<th>${x.label}</th>`).join('')}<th></th></tr></thead>
      <tbody>${rows.map(r => `<tr><td>${fmtShort(r.date)}</td>${MEASUREMENTS.map(x => `<td>${r[x.key] ?? '–'}</td>`).join('')}
        <td><button class="icon-btn plain" style="width:32px;height:32px" data-action="delete-checkin" data-id="${r.id}" aria-label="Delete measurements">${icon('trash')}</button></td></tr>`).join('')}</tbody>
    </table></div>
  </div>` : empty('trend', 'No measurements yet', 'Add weight and measurements to see progress charts.')}`;
}

function prBoard(c) {
  const { best, first } = prData(c);
  const list = [...best.entries()].sort((a, b) => b[1].date.localeCompare(a[1].date) || a[1].name.localeCompare(b[1].name));
  if (!list.length) return '';
  const shown = ui.allPRs ? list : list.slice(0, 6);
  return `
  <div class="section-title">${icon('trophy', 'title-icon')}Personal bests <span class="muted small">${list.length} exercise${list.length === 1 ? '' : 's'}</span></div>
  <div class="pr-grid stagger">
    ${shown.map(([k, r], i) => {
      const f = first.get(k), gain = f && f !== r ? prGain(r, f) : '';
      return `<div class="card pr-card" style="--i:${Math.min(i, 8)}">
        <div class="pr-name">${esc(r.name)}</div>
        <div class="pr-value">${fmtLift(r)}</div>
        <div class="pr-meta">${relDay(r.date)}${gain ? ` · <span class="pos">${gain}</span> since first` : ''}</div>
      </div>`;
    }).join('')}
  </div>
  ${list.length > 6 ? `<button class="btn btn-ghost btn-block btn-sm" data-action="toggle-prs" style="margin-top:6px">${ui.allPRs ? 'Show fewer' : `Show all ${list.length}`}</button>` : ''}`;
}

function drawChart() {
  const el = $('#chart'); if (!el) return;
  const c = Store.client(route().id); if (!c) return;
  const m = MEASUREMENTS.find(x => x.key === ui.metric) || MEASUREMENTS[0];
  const pts = sortedProgress(c).filter(p => p[m.key] != null && p[m.key] !== '').map(p => ({ date: p.date, value: +p[m.key] }));
  renderLineChart(el, pts, { unit: metricUnit(m) });
}
function drawWellChart() {
  const el = $('#wellChart'); if (!el) return;
  const c = Store.client(route().id); if (!c) return;
  const pts = sortedCheckins(c).map(ci => ({ date: ci.date, value: wellbeing(ci) })).filter(p => p.value != null);
  renderLineChart(el, pts.map(p => ({ ...p, value: +p.value.toFixed(1) })), { unit: '/ 5', emptyText: 'Add two check-ins to see a trend.', min: 1, max: 5 });
}
let resizeTimer;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { drawChart(); drawWellChart(); drawRevenueChart(); moveTabIndicator(); }, 150); });

// --- Photos tab
function photosTab(c) {
  const list = [...c.photos].sort((a, b) => b.date.localeCompare(a.date));
  ui.photoSel = ui.photoSel.filter(id => c.photos.some(p => p.id === id));
  const sel = ui.photoSel;
  return `
  <button class="btn btn-primary btn-block" data-action="add-photo" data-id="${c.id}">${icon('camera')}Upload progress photo</button>
  <div class="section-title">Gallery <span class="muted small">${list.length ? 'Tap two photos to compare' : ''}</span></div>
  ${list.length ? `
  <div class="photo-grid stagger">
    ${list.map((p, i) => {
      const n = sel.indexOf(p.id) + 1;
      return `<button class="photo ${n ? 'selected' : ''}" data-action="select-photo" data-id="${p.id}" style="--i:${Math.min(i, 8)}">
        <img ${imgAttr(p.src)} alt="Progress photo ${fmtShort(p.date)}">
        <span class="sel">${n || ''}</span>
        <span class="cap">${fmtShort(p.date)}${p.source === 'client' ? ' · 📲' : ''}${p.note ? `<br><span style="font-weight:500;opacity:.75">${esc(p.note)}</span>` : ''}</span>
      </button>`;
    }).join('')}
  </div>
  ${sel.length ? `
  <div class="compare-bar card" style="display:flex;gap:10px;align-items:center;padding:10px">
    ${sel.length === 2
      ? `<button class="btn btn-primary" style="flex:1" data-action="compare-photos">${icon('compare')}Compare side by side</button>`
      : `<span class="muted small" style="flex:1;padding-left:6px">Select one more photo to compare</span>
         <button class="btn btn-danger btn-sm" data-action="delete-photo" data-id="${sel[0]}">${icon('trash')}Delete</button>`}
    <button class="icon-btn" data-action="clear-photo-sel" aria-label="Clear selection">${icon('x')}</button>
  </div>` : ''}` : empty('image', 'No photos yet', 'Upload progress pictures to compare them over time.')}`;
}

// --- Meals tab
function mealsTab(c) {
  const meals = [...c.mealPlan].sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  const kcal = meals.reduce((s, m) => s + (+m.calories || 0), 0);
  const prot = meals.reduce((s, m) => s + (+m.protein || 0), 0);
  const pct = (v, t) => (t ? Math.min(100, (v / t) * 100) : 0) + '%';
  return `
  <div class="macro-card">
    <div class="card macro">
      <div class="label">${icon('flame')}Calories</div>
      <div class="top"><b>${fmtNum(kcal)}</b><span>/ ${fmtNum(c.calorieTarget || 0)} kcal</span></div>
      <div class="bar"><i data-w="${pct(kcal, c.calorieTarget)}"></i></div>
    </div>
    <div class="card macro">
      <div class="label">${icon('bolt')}Protein</div>
      <div class="top"><b>${fmtNum(prot)} g</b><span>/ ${fmtNum(c.proteinTarget || 0)} g</span></div>
      <div class="bar"><i data-w="${pct(prot, c.proteinTarget)}"></i></div>
    </div>
  </div>
  <div style="display:flex;gap:10px">
    <button class="btn btn-primary" style="flex:1" data-action="add-meal" data-id="${c.id}">${icon('plus')}Add meal</button>
    <button class="btn btn-secondary" data-action="edit-targets" data-id="${c.id}">${icon('target')}Targets</button>
  </div>
  <div class="section-title">Daily plan <span class="muted small">${meals.length} meals</span></div>
  <div class="list stagger">
    ${meals.length ? meals.map((m, i) => `
      <div class="row meal" data-action="edit-meal" data-id="${m.id}" style="--i:${i}">
        <div class="time">${esc(m.time || '')}</div>
        <div class="grow">
          <div class="title">${esc(m.name)}</div>
          <div class="foods">${esc(m.foods || '')}</div>
          <span class="chip">${icon('flame')}${m.calories || 0} kcal</span> <span class="chip accent">${m.protein || 0} g protein</span>
        </div>
        <button class="icon-btn plain" data-action="delete-meal" data-id="${m.id}" aria-label="Delete meal">${icon('trash')}</button>
      </div>`).join('') : empty('meal', 'No meals planned', 'Add meals to build a daily plan.')}
  </div>`;
}

// --- Gym plan tab
function gymTab(c) {
  const tk = dayKey(today());
  const pws = activePrescribed(c);
  return `
  <div class="section-title" style="margin-top:0">Workouts <span class="muted small">${pws.length ? 'In their app to follow and record' : ''}</span></div>
  <button class="btn btn-primary btn-block" data-action="new-pw" data-id="${c.id}">${icon('plus')}New workout</button>
  <div class="list stagger" style="margin-top:12px">
    ${pws.length ? pws.map((p, i) => `
    <div class="card pw-card" style="--i:${Math.min(i, 8)}">
      <div class="pw-head">
        <div class="grow"><div class="title">${esc(p.name)}</div><div class="sub muted small">${esc(scheduleText(p))} · ${p.exercises.length} exercise${p.exercises.length === 1 ? '' : 's'}${workoutsForDay(c).includes(p) ? ' · <b class="accent-text">Today</b>' : ''}</div></div>
        <button class="btn btn-primary btn-sm" data-action="start-pw" data-id="${p.id}">${icon('dumbbell')}Start</button>
        <button class="icon-btn plain" style="color:var(--muted)" data-action="copy-pw" data-id="${p.id}" aria-label="Give to other clients" title="Give to other clients">${icon('copy')}</button>
        <button class="icon-btn plain" style="color:var(--muted)" data-action="edit-pw" data-id="${p.id}" aria-label="Edit workout">${icon('edit')}</button>
      </div>
      ${p.notes ? `<div class="rec-coach">${icon('edit')}${esc(p.notes)}</div>` : ''}
      <div class="pw-preview">${pwPreviewHTML(p)}</div>
    </div>`).join('') : `<p class="muted small" style="margin:0 2px">Build workouts with supersets, tempo, rest and notes. ${esc(c.name.split(' ')[0])} sees them in their app, with what they lifted last time, and records every set.</p>`}
  </div>
  <div class="section-title">Weekly plan</div>
  <p class="muted" style="margin:0 0 14px">Weekly programme. Tap a day to edit it.</p>
  <div class="week stagger">
    ${DAYS.map((d, i) => {
      const p = c.gymPlan[d] || { focus: 'Rest', notes: '' };
      const rest = !p.focus || /^rest$/i.test(p.focus);
      return `<div class="card day-card ${rest ? 'rest' : ''} ${d === tk ? 'today' : ''}" data-action="edit-day" data-day="${d}" style="--i:${i}">
        <div class="day-name">${d}${d === tk ? '<div style="font-size:10px">Today</div>' : ''}</div>
        <div style="flex:1;min-width:0"><div class="focus">${esc(p.focus || 'Rest')}</div>${p.notes ? `<div class="notes">${esc(p.notes)}</div>` : ''}</div>
      </div>`;
    }).join('')}
  </div>`;
}

// --- Weekly check-ins tab
function checkinsTab(c) {
  const list = sortedCheckins(c).reverse();
  const st = checkinStatus(c);
  const recent = list.slice(0, 4).map(wellbeing).filter(v => v != null);
  const avg = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : null;
  return `
  <div class="card checkin-status ${st.due ? 'due' : ''}">
    <div class="row-icon ${st.due ? 'warn' : 'paid'}">${icon('smile')}</div>
    <div class="grow">
      <div class="title">${!st.last ? 'No check-ins yet' : st.due ? `Check-in due · last one ${st.days} days ago` : `Up to date · last one ${relDay(st.last.date).toLowerCase()}`}</div>
      <div class="sub">${avg != null ? `Average wellbeing (last ${recent.length}): <b class="score ${scoreClass(avg)}">${avg.toFixed(1)} / 5</b>` : 'Ask how their week went: energy, sleep, mood, stress and nutrition.'}</div>
    </div>
  </div>
  <button class="btn btn-primary btn-block" data-action="add-weekly" data-id="${c.id}" style="margin-top:12px">${icon('plus')}New weekly check-in</button>
  ${list.length > 1 ? `
  <div class="section-title">Wellbeing trend</div>
  <div class="card chart-card"><div class="chart-wrap" id="wellChart"></div></div>` : ''}
  <div class="section-title">History <span class="muted small">${list.length}</span></div>
  <div class="list stagger">
    ${list.length ? list.map((ci, i) => {
      const w = wellbeing(ci);
      return `
      <div class="card checkin-card" style="--i:${Math.min(i, 8)}">
        <div class="checkin-head">
          <div><div class="title">${fmtLong(ci.date)}${fromApp(ci)}</div><div class="sub muted small">${relDay(ci.date)}${ci.weight != null ? ` · ${ci.weight} ${unit()}` : ''}</div></div>
          ${w != null ? `<span class="score-pill ${scoreClass(w)}">${w.toFixed(1)}</span>` : ''}
          <button class="icon-btn plain" data-action="edit-weekly" data-id="${ci.id}" aria-label="Edit check-in">${icon('edit')}</button>
        </div>
        <div class="ratings">
          ${RATINGS.map(r => ci[r.key] == null ? '' : `<div class="rating"><span>${r.label}</span><div class="dots ${scoreClass(r.invert ? 6 - ci[r.key] : ci[r.key])}">${[1, 2, 3, 4, 5].map(n => `<i class="${n <= ci[r.key] ? 'on' : ''}"></i>`).join('')}</div></div>`).join('')}
        </div>
        ${ci.wins ? `<div class="ci-note"><b>Wins</b>${esc(ci.wins)}</div>` : ''}
        ${ci.struggles ? `<div class="ci-note"><b>Struggles</b>${esc(ci.struggles)}</div>` : ''}
        ${ci.coachNotes ? `<div class="ci-note coach"><b>Coach notes</b>${esc(ci.coachNotes)}</div>` : ''}
      </div>`;
    }).join('') : empty('smile', 'No weekly check-ins yet', 'Check in once a week to spot problems early and keep clients on track.')}
  </div>`;
}

// --- Habits tab
function habitsTab(c) {
  const habits = c.habits || [];
  const t = today();
  const days = Array.from({ length: 7 }, (_, i) => addDays(t, i - 6));
  const doneToday = habits.filter(h => (h.done || []).includes(t)).length;
  return `
  ${habits.length ? `
  <div class="card habit-summary">
    <div class="ring" style="--p:${habits.length ? (doneToday / habits.length) * 100 : 0}"><span>${doneToday}/${habits.length}</span></div>
    <div class="grow"><div class="title">${doneToday === habits.length ? 'All habits done today 🎉' : 'Today'}</div>
      <div class="sub">Tap a day to tick it off. Tap a habit's name to edit it.</div></div>
  </div>` : ''}
  <button class="btn btn-primary btn-block" data-action="add-habit" data-id="${c.id}" style="margin:12px 0 4px">${icon('plus')}Add habit</button>
  <div class="list stagger" style="margin-top:14px">
    ${habits.length ? habits.map((h, i) => {
      const st = habitStats(h), done = new Set(h.done || []);
      return `
      <div class="card habit" style="--i:${Math.min(i, 8)}">
        <div class="habit-head">
          <button class="habit-name" data-action="edit-habit" data-id="${h.id}"><b>${esc(h.name)}</b>${h.target ? `<span>${esc(h.target)}</span>` : ''}</button>
          <span class="streak ${st.cur ? 'on' : ''}" title="Current streak">${icon('flame')}${st.cur}</span>
        </div>
        <div class="habit-days">
          ${days.map(d => `<button class="hday ${done.has(d) ? 'on' : ''} ${d === t ? 'today' : ''}" data-action="toggle-habit" data-id="${h.id}" data-day="${d}" aria-label="${esc(h.name)} on ${fmtDay(d)}${done.has(d) ? ', done' : ''}">
            <span>${d === t ? 'Today' : toDate(d).toLocaleDateString(undefined, { weekday: 'narrow' })}</span><i>${icon('check')}</i></button>`).join('')}
        </div>
        <div class="habit-foot"><span>Best streak <b>${st.best} day${st.best === 1 ? '' : 's'}</b></span><span>Last 30 days <b class="score ${st.pct >= 80 ? 'good' : st.pct >= 50 ? 'ok' : 'low'}">${st.pct}%</b></span></div>
      </div>`;
    }).join('') : empty('flame', 'No habits yet', 'Small daily habits (water, steps, sleep) add up. Add one to start a streak.')}
  </div>`;
}

// --- Payments tab
function billingTab(c) {
  const b = billing(c);
  const history = [
    ...(c.packages || []).map(p => ({ ...p, kind: 'package' })),
    ...(c.payments || []).map(p => ({ ...p, kind: 'payment' })),
  ].sort((x, y) => y.date.localeCompare(x.date) || (x.kind === 'payment' ? -1 : 1));
  const usedPct = b.bought ? Math.min(100, (b.used / b.bought) * 100) + '%' : '0%';
  const paidPct = b.charged ? Math.min(100, (b.paid / b.charged) * 100) + '%' : '0%';
  return `
  <div class="macro-card">
    <div class="card macro">
      <div class="label">${icon('ticket')}Sessions left</div>
      <div class="top"><b class="${b.active && b.left <= 0 ? 'neg' : ''}">${b.active ? b.left : '–'}</b><span>${b.active ? `${b.used} of ${b.bought} used` : 'No package yet'}</span></div>
      <div class="bar"><i data-w="${usedPct}"></i></div>
    </div>
    <div class="card macro">
      <div class="label">${icon('wallet')}${b.owed < 0 ? 'In credit' : 'Balance owed'}</div>
      <div class="top"><b class="${b.owed > 0 ? 'neg' : ''}">${money(Math.abs(b.owed))}</b><span>${money(b.paid)} of ${money(b.charged)} paid</span></div>
      <div class="bar"><i data-w="${paidPct}"></i></div>
    </div>
  </div>
  <div style="display:flex;gap:10px">
    <button class="btn btn-primary" style="flex:1" data-action="add-package" data-id="${c.id}">${icon('plus')}Package</button>
    <button class="btn btn-secondary" style="flex:1" data-action="add-payment" data-id="${c.id}">${icon('plus')}Payment</button>
  </div>
  <p class="muted small" style="margin:12px 2px 0">Each session you tick off on the schedule uses one session from their package.</p>
  <div class="section-title">History <span class="muted small">${history.length} item${history.length === 1 ? '' : 's'}</span></div>
  <div class="list stagger">
    ${history.length ? history.map((h, i) => h.kind === 'package' ? `
      <div class="row" style="--i:${Math.min(i, 8)}">
        <div class="row-icon">${icon('ticket')}</div>
        <div class="grow"><div class="title">${esc(h.name || 'Package')}</div><div class="sub">${fmtShort(h.date)} · ${h.sessions} session${h.sessions == 1 ? '' : 's'}</div></div>
        <span class="chip">${money(h.price)}</span>
        <button class="icon-btn plain" data-action="delete-package" data-id="${h.id}" aria-label="Delete package">${icon('trash')}</button>
      </div>` : `
      <div class="row" style="--i:${Math.min(i, 8)}">
        <div class="row-icon paid">${icon('wallet')}</div>
        <div class="grow"><div class="title">Payment received</div><div class="sub">${fmtShort(h.date)}${h.method ? ' · ' + esc(h.method) : ''}${h.note ? ' · ' + esc(h.note) : ''}</div></div>
        <span class="chip accent">+${money(h.amount)}</span>
        <button class="icon-btn plain" data-action="delete-payment" data-id="${h.id}" aria-label="Delete payment">${icon('trash')}</button>
      </div>`).join('') : empty('wallet', 'No packages or payments yet', 'Sell a package to start tracking sessions and money owed.')}
  </div>`;
}

// ---------- Schedule ----------
function pageSchedule() {
  const t = today();
  const start = addDays(weekStart(t), 0);
  const days = Array.from({ length: 21 }, (_, i) => addDays(start, i));
  const sel = ui.scheduleDay;
  const list = sessionsOn(sel);
  return `
  <div class="page-head">
    <div><div class="eyebrow">${list.length} session${list.length === 1 ? '' : 's'} · ${relDay(sel)}</div><h1 class="page-title">Schedule</h1></div>
    <button class="btn btn-primary btn-sm" data-action="add-session">${icon('plus')}Book</button>
  </div>
  <div class="day-strip" id="dayStrip">
    ${days.map(d => {
      const dt = toDate(d);
      return `<button class="day-pill ${d === sel ? 'active' : ''} ${sessionsOn(d).length ? 'has' : ''}" data-action="pick-day" data-day="${d}">
        <span>${d === t ? 'Today' : dt.toLocaleDateString(undefined, { weekday: 'short' })}</span><b>${dt.getDate()}</b><i></i></button>`;
    }).join('')}
  </div>
  <div class="section-title" style="margin-top:6px">${fmtLong(sel)}
    <button class="link" data-action="export-ics">${icon('calendar', 'link-icon')}Add to calendar</button></div>
  <div class="list stagger">
    ${list.length ? list.map((s, i) => sessionRow(s, i, true)).join('') : empty('calendar', 'No sessions', `<div style="margin-top:12px"><button class="btn btn-secondary btn-sm" data-action="add-session" data-day="${sel}">${icon('plus')}Book a session</button></div>`)}
  </div>`;
}

// ---------- Business dashboard ----------
const monthOf = iso => iso.slice(0, 7);
function shiftMonth(ym, n) { const d = new Date(ym + '-15T12:00:00'); d.setMonth(d.getMonth() + n); return isoDate(d).slice(0, 7); }
const monthName = (ym, opts = { month: 'long', year: 'numeric' }) => new Date(ym + '-15T12:00:00').toLocaleDateString(undefined, opts);
function lastActivity(c) {
  const dates = [...c.workouts.map(w => w.date), ...Store.sessions.filter(s => s.clientId === c.id && s.done).map(s => s.date)].filter(d => d <= today());
  return dates.sort().pop() || null;
}
function monthStats(ym) {
  let revenue = 0, sold = 0;
  Store.clients.forEach(c => {
    (c.payments || []).forEach(p => { if (monthOf(p.date) === ym) revenue += +p.amount || 0; });
    (c.packages || []).forEach(p => { if (monthOf(p.date) === ym) sold += +p.price || 0; });
  });
  const inMonth = Store.sessions.filter(s => monthOf(s.date) === ym && Store.client(s.clientId));
  const sessions = inMonth.filter(s => s.done).length;
  const booked = inMonth.length;
  const newClients = Store.clients.filter(c => c.startDate && monthOf(c.startDate) === ym).length;
  const owedNow = Store.clients.reduce((t, c) => t + Math.max(0, billing(c).owed), 0);
  return { revenue, sold, sessions, booked, newClients, owedNow };
}

function pageBusiness() {
  const ym = ui.bizMonth, cur = today().slice(0, 7);
  const m = monthStats(ym), prev = monthStats(shiftMonth(ym, -1));
  const t = today();
  const active = Store.clients.filter(c => { const a = lastActivity(c); return a && a >= addDays(t, -30); }).length;
  const owing = Store.clients.map(c => ({ c, b: billing(c) })).filter(x => x.b.owed > 0).sort((a, b) => b.b.owed - a.b.owed);
  const low = Store.clients.map(c => ({ c, b: billing(c) })).filter(x => x.b.active && x.b.left <= 2).sort((a, b) => a.b.left - b.b.left);
  const due = Store.clients.filter(c => checkinStatus(c).due);
  const quiet = Store.clients.map(c => ({ c, last: lastActivity(c) }))
    .filter(x => (x.last ? x.last < addDays(t, -14) : (x.c.startDate || t) < addDays(t, -14))).sort((a, b) => (a.last || '').localeCompare(b.last || ''));
  const delta = (a, b, fmt) => {
    if (!b && !a) return '<span class="muted">No change</span>';
    const d = a - b;
    return d === 0 ? '<span class="muted">Same as last month</span>' : `<span class="${d > 0 ? 'pos' : 'neg'}">${d > 0 ? '▲' : '▼'} ${fmt(Math.abs(d))}</span> <span class="muted">vs last month</span>`;
  };
  const tile = (ic, value, label, sub, i) => `<div class="card stat" style="--i:${i}"><div class="stat-icon">${icon(ic)}</div><div class="value">${value}</div><div class="label">${label}</div>${sub ? `<div class="stat-sub">${sub}</div>` : ''}</div>`;
  const listCard = (ic, title, items, emptyText) => `
    <div class="card biz-list">
      <div class="biz-list-head">${icon(ic)}${title}<span class="muted small">${items.length}</span></div>
      ${items.length ? items.slice(0, 6).join('') : `<p class="muted small" style="margin:6px 0 2px">${emptyText}</p>`}
      ${items.length > 6 ? `<p class="muted small" style="margin:8px 0 0">and ${items.length - 6} more</p>` : ''}
    </div>`;
  const line = (c, right, tab) => `<a class="biz-line" href="#/client/${c.id}" data-action="open-client-tab" data-id="${c.id}" data-tab="${tab}">${avatar(c, 'xs')}<span class="grow">${esc(c.name)}</span>${right}</a>`;
  return `
  <div class="page-head">
    <div><div class="eyebrow">Business</div><h1 class="page-title">${monthName(ym)}</h1></div>
    <div class="month-nav">
      <button class="icon-btn" data-action="biz-month" data-n="-1" aria-label="Previous month">${icon('back')}</button>
      <button class="icon-btn" data-action="biz-month" data-n="1" aria-label="Next month" ${ym >= cur ? 'disabled' : ''}>${icon('chevron')}</button>
    </div>
  </div>
  <div class="grid grid-4 stagger">
    ${tile('wallet', money(m.revenue), 'Received', delta(m.revenue, prev.revenue, money), 0)}
    ${tile('ticket', money(m.sold), 'Packages sold', delta(m.sold, prev.sold, money), 1)}
    ${tile('calendar', m.sessions, `Sessions done${m.booked > m.sessions && ym === cur ? ` · ${m.booked - m.sessions} still booked` : ''}`, delta(m.sessions, prev.sessions, String), 2)}
    ${tile('users', active, 'Active clients', `<span class="muted">Trained in the last 30 days${m.newClients ? ` · ${m.newClients} new this month` : ''}</span>`, 3)}
  </div>
  <div class="section-title">Money received <span class="muted small">Last 6 months</span></div>
  <div class="card chart-card"><div class="chart-wrap" id="revChart"></div></div>
  <div class="section-title">Needs attention</div>
  <div class="grid grid-md-2 biz-lists">
    ${listCard('wallet', 'Owe you money', owing.map(x => line(x.c, `<b class="neg">${money(x.b.owed)}</b>`, 'billing')), 'Nobody owes you anything. 🎉')}
    ${listCard('ticket', 'Low on sessions', low.map(x => line(x.c, `<b class="${x.b.left <= 0 ? 'neg' : 'warn-text'}">${x.b.left <= 0 ? 'None left' : x.b.left + ' left'}</b>`, 'billing')), 'Every client with a package has sessions left.')}
    ${listCard('smile', 'Check-in due', due.map(c => { const st = checkinStatus(c); return line(c, `<span class="muted small">${st.last ? st.days + ' days ago' : 'Never'}</span>`, 'checkins'); }), 'Everyone has checked in this week.')}
    ${listCard('alert', 'Gone quiet', quiet.map(x => line(x.c, `<span class="muted small">${x.last ? relDay(x.last) : 'No sessions yet'}</span>`, 'workouts')), 'Everyone has trained in the last 2 weeks.')}
  </div>
  <p class="muted small" style="margin-top:18px">“Received” counts payments dated in the month. “Owed to you” is what clients owe right now across all their packages.</p>`;
}

function drawRevenueChart() {
  const el = $('#revChart'); if (!el) return;
  const ym = ui.bizMonth;
  const bars = Array.from({ length: 6 }, (_, i) => shiftMonth(ym, i - 5)).map(k => ({
    label: monthName(k, { month: 'short' }), title: monthName(k), value: monthStats(k).revenue, active: k === ym,
  }));
  renderBarChart(el, bars, { fmt: money, label: 'Money received per month, last 6 months' });
}

// ---------- Library: templates & exercises ----------
/** Built-in exercises, your own, and any other names used in logged workouts. */
function allExercises() {
  const map = new Map();
  EXERCISE_LIBRARY.forEach(e => map.set(exKey(e.name), { ...e, notes: '' }));
  Store.customExercises.forEach(e => map.set(exKey(e.name), { ...e, custom: true }));
  Store.clients.forEach(c => c.workouts.forEach(w => w.exercises.forEach(e => {
    const k = exKey(e.name);
    if (k && !map.has(k)) map.set(k, { name: e.name.trim(), category: 'Other', notes: '', fromWorkouts: true });
  })));
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}
/** Every client's best lift on one exercise, best first. */
function leaderboard(name) {
  const k = exKey(name);
  return Store.clients.map(c => ({ client: c, rec: prData(c).best.get(k) })).filter(x => x.rec)
    .sort((a, b) => (beats(a.rec, b.rec) ? -1 : beats(b.rec, a.rec) ? 1 : 0));
}

function pageLibrary() {
  const t = ui.libTab;
  return `
  <div class="page-head">
    <div><div class="eyebrow">Programming</div><h1 class="page-title">Library</h1></div>
    <button class="btn btn-primary btn-sm" data-action="${t === 'templates' ? 'add-template' : 'add-library-ex'}">${icon('plus')}New</button>
  </div>
  <div class="seg seg-block" style="margin-bottom:18px">
    <button class="${t === 'templates' ? 'active' : ''}" data-action="lib-tab" data-tab="templates">Templates</button>
    <button class="${t === 'exercises' ? 'active' : ''}" data-action="lib-tab" data-tab="exercises">Exercises</button>
  </div>
  ${t === 'templates' ? templatesHTML() : exercisesHTML()}`;
}

function templatesHTML() {
  const list = [...Store.templates].sort((a, b) => a.name.localeCompare(b.name));
  if (!list.length) return empty('bookmark', 'No templates yet', `Save a workout once and load it for any client in one tap.
    <div style="margin-top:14px;display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
      <button class="btn btn-primary btn-sm" data-action="add-starters">${icon('plus')}Add starter templates</button>
      <button class="btn btn-secondary btn-sm" data-action="add-template">Create my own</button></div>`);
  return `
  <p class="muted" style="margin:0 0 14px">Tap a template to edit it, or <b>Use</b> to log it for a client.</p>
  <div class="grid grid-md-2 stagger">
    ${list.map((tp, i) => `
      <div class="row template-row" data-action="edit-template" data-id="${tp.id}" style="--i:${Math.min(i, 8)}">
        <div class="row-icon paid">${icon('dumbbell')}</div>
        <div class="grow">
          <div class="title">${esc(tp.name)}</div>
          <div class="sub">${tp.exercises.length} exercise${tp.exercises.length === 1 ? '' : 's'} · ${esc(tp.exercises.map(e => e.name).join(', '))}</div>
        </div>
        <button class="btn btn-secondary btn-sm" data-action="use-template" data-id="${tp.id}">Use</button>
      </div>`).join('')}
  </div>`;
}

function exercisesHTML() {
  return `
  <div class="search">${icon('search')}<input class="input" id="libSearch" type="search" placeholder="Search exercises" value="${esc(ui.libSearch)}" autocomplete="off"></div>
  <div class="metric-chips">
    ${['All', ...EX_CATEGORIES, 'Other'].map(c => `<button class="${ui.libCat === c ? 'active' : ''}" data-action="lib-cat" data-cat="${c}">${c}</button>`).join('')}
  </div>
  <div id="libList">${exerciseListHTML()}</div>`;
}

function exerciseListHTML() {
  const q = ui.libSearch.trim().toLowerCase();
  const list = allExercises().filter(e => (ui.libCat === 'All' || e.category === ui.libCat) && (!q || e.name.toLowerCase().includes(q)));
  if (!list.length) return empty('search', 'No exercises found', `<div style="margin-top:12px"><button class="btn btn-secondary btn-sm" data-action="add-library-ex">${icon('plus')}Add an exercise</button></div>`);
  const groups = [...EX_CATEGORIES, 'Other'].map(cat => [cat, list.filter(e => e.category === cat)]).filter(([, l]) => l.length);
  return groups.map(([cat, l]) => `
    <div class="section-title" style="font-size:15px;margin:20px 0 10px">${cat} <span class="muted small">${l.length}</span></div>
    <div class="list">
      ${l.map(e => `
        <button class="row ex-row" data-action="open-exercise" data-name="${esc(e.name)}">
          <div class="grow"><div class="title">${esc(e.name)}</div>
            ${e.custom || e.fromWorkouts || e.notes ? `<div class="sub">${e.custom ? 'Your exercise' : 'From your workouts'}${e.notes ? ' · ' + esc(e.notes) : ''}</div>` : ''}</div>
          <span class="chev">${icon('chevron')}</span>
        </button>`).join('')}
    </div>`).join('');
}

// ---------- Settings ----------
function pageSettings() {
  const s = Store.settings;
  return `
  <div class="page-head"><div><div class="eyebrow">Preferences</div><h1 class="page-title">Settings</h1></div></div>
  <div class="settings-group">
    <div class="card">
      <div class="field" style="margin:0"><label for="trainerName">Your name (shown on the home screen)</label>
        <input id="trainerName" value="${esc(s.trainerName)}" placeholder="Coach"></div>
    </div>
    <div class="card setting">
      <div class="grow"><div class="title">Weight unit</div><div class="sub">Used for lifts and body weight</div></div>
      <div class="seg">${['kg', 'lb'].map(u => `<button class="${s.unit === u ? 'active' : ''}" data-action="set-unit" data-unit="${u}">${u}</button>`).join('')}</div>
    </div>
    <div class="card setting">
      <div class="grow"><div class="title">Currency</div><div class="sub">Used for packages and payments</div></div>
      <div class="seg">${['£', '$', '€'].map(u => `<button class="${currency() === u ? 'active' : ''}" data-action="set-currency" data-val="${u}">${u}</button>`).join('')}</div>
    </div>
  </div>
  <div class="section-title">Reminders</div>
  <div class="settings-group">
    <div class="card setting">
      <div class="grow"><div class="title">Session alerts on this device</div><div class="sub">Before each session, while Track3D is open${notifyOn() && !systemAlerts() ? ' (inside the app only: this browser blocks notifications)' : ''}. When it's closed, use “Add to calendar” on the Schedule page.</div></div>
      <div class="seg">${['Off', 'On'].map(v => `<button class="${(notifyOn() ? 'On' : 'Off') === v ? 'active' : ''}" data-action="set-notify" data-val="${v}">${v}</button>`).join('')}</div>
    </div>
    <div class="card setting">
      <div class="grow"><div class="title">Remind me</div><div class="sub">Before each session (alerts and calendar)</div></div>
      <div class="seg">${[15, 30, 60].map(m => `<button class="${reminderLead() === m ? 'active' : ''}" data-action="set-lead" data-val="${m}">${m < 60 ? m + 'm' : '1h'}</button>`).join('')}</div>
    </div>
    <div class="card">
      <div class="field" style="margin:0"><label for="reminderMessage">Client reminder message</label>
        <textarea id="reminderMessage" placeholder="${esc(DEFAULT_REMINDER)}">${esc(Store.settings.reminderMessage || DEFAULT_REMINDER)}</textarea>
        <span class="muted small">Use {name}, {type}, {when}, {time} and {trainer}. They are filled in for each session.</span></div>
    </div>
  </div>
  <div class="section-title">Programming</div>
  <div class="settings-group">
    <a class="card setting" href="#/library">
      <div class="grow"><div class="title">Templates & exercise library</div><div class="sub">${Store.templates.length} template${Store.templates.length === 1 ? '' : 's'} · ${allExercises().length} exercises</div></div>
      <span class="chev muted">${icon('chevron')}</span>
    </a>
  </div>
  <div class="section-title">Your data</div>
  <div class="settings-group">
    <div class="card setting">
      <div class="grow"><div class="title">Signed in</div><div class="sub">${esc(Cloud.user?.email || '')}. Your data is saved to your account and shared by every device you sign in on.</div></div>
      <button class="btn btn-secondary btn-sm" data-action="sign-out">Sign out</button>
    </div>
    <div class="card setting">
      <div class="grow"><div class="title">Export backup</div><div class="sub">Download clients, workouts, plans and sessions as a file (photos stay in your account)</div></div>
      <button class="btn btn-secondary btn-sm" data-action="export">${icon('download')}Export</button>
    </div>
    <div class="card setting">
      <div class="grow"><div class="title">Import backup</div><div class="sub">Restore from an exported file (replaces current data)</div></div>
      <label class="btn btn-secondary btn-sm">${icon('upload')}Import<input type="file" accept="application/json,.json" id="importFile" hidden></label>
    </div>
    <div class="card setting">
      <div class="grow"><div class="title">Reset to example data</div><div class="sub">Replace everything with the demo clients</div></div>
      <button class="btn btn-secondary btn-sm" data-action="reset-demo">${icon('refresh')}Reset</button>
    </div>
    <div class="card setting">
      <div class="grow"><div class="title">Delete all data</div><div class="sub">Start fresh with no clients</div></div>
      <button class="btn btn-danger btn-sm" data-action="clear-all">${icon('trash')}Delete</button>
    </div>
  </div>`;
}

// ---------------------------------------------------------------------------
// Bottom sheet & toast
// ---------------------------------------------------------------------------
let sheetSubmit = null;
function openSheet({ title, html, onSubmit, wide = false }) {
  $('#sheetTitle').textContent = title;
  const body = $('#sheetBody');
  body.innerHTML = html;
  body.scrollTop = 0;
  hydrateIcons(body);
  Cloud.resolveImages(body);
  sheetSubmit = onSubmit || null;
  $('#sheet').classList.toggle('wide', wide);
  $('#sheet').classList.add('open');
  $('#sheetBackdrop').classList.add('open');
  document.body.style.overflow = 'hidden';
  if (matchMedia('(min-width: 900px)').matches) setTimeout(() => $('#sheetBody input:not([type=hidden]):not([type=file]), #sheetBody select')?.focus(), 200);
}
function closeSheet() {
  if (typeof Voice !== 'undefined') Voice.stop();
  $('#sheet').classList.remove('open');
  $('#sheetBackdrop').classList.remove('open');
  document.body.style.overflow = '';
  sheetSubmit = null;
}
$('#sheetBackdrop').addEventListener('click', closeSheet);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
let sheetBusy = false;
$('#sheetBody').addEventListener('submit', async e => {
  e.preventDefault();
  if (!sheetSubmit || sheetBusy) return;
  const form = e.target, handler = sheetSubmit;
  const btn = form.querySelector('[type=submit]');
  const data = Object.fromEntries(new FormData(form));
  sheetBusy = true;
  if (btn) { btn.disabled = true; btn.classList.add('loading'); }
  try {
    if ((await handler(data, form)) !== false && sheetSubmit === handler) closeSheet();
  } catch (err) {
    console.error(err);
    toast(err.message || 'Something went wrong. Check your connection.', true);
  } finally {
    sheetBusy = false;
    if (btn) { btn.disabled = false; btn.classList.remove('loading'); }
  }
});

let toastTimer;
function toast(msg, error = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('error', error);
  t.classList.remove('pr');
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), error ? 4200 : 2200);
}

function celebrate(msg) {
  toast(msg);
  const t = $('#toast');
  t.classList.remove('pr'); void t.offsetWidth; t.classList.add('pr');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show', 'pr'), 4000);
}

function confirmSheet(title, message, label, onYes) {
  openSheet({
    title,
    html: `<form><p class="muted" style="margin:0 0 18px">${message}</p>
      <div class="sheet-actions"><button type="button" class="btn btn-secondary" data-action="close-sheet">Cancel</button>
      <button class="btn btn-danger" type="submit" style="background:var(--danger);color:#fff">${label}</button></div></form>`,
    onSubmit: () => { onYes(); },
  });
}

/** Record a change (saved to the cloud in the background) and show a message. */
function save(mutate, msg) {
  Store.commit(mutate);
  if (msg) toast(msg);
  const won = checkGoals();
  if (won.length) { Store.save(); setTimeout(() => celebrate(won.join(' · ')), 1800); }
  return true;
}

// ---------------------------------------------------------------------------
// Image helpers (resize before saving so browser storage lasts longer)
// ---------------------------------------------------------------------------

document.addEventListener('change', async e => {
  const input = e.target;
  if (input.matches('input[type=file][data-image]')) {
    const file = input.files[0]; if (!file) return;
    const drop = input.closest('.photo-drop');
    try {
      const data = await readImage(file, +input.dataset.image || 900);
      drop.querySelector('input[type=hidden]').value = data;
      drop.querySelector('.preview').innerHTML = `<img src="${data}" alt="">`;
    } catch { toast('Could not read that image. Try a JPG or PNG.', true); }
  }
  if (input.id === 'importFile') importBackup(input.files[0]);
});

document.addEventListener('input', e => {
  if (e.target.id === 'clientSearch') {
    ui.search = e.target.value;
    const list = $('#clientList');
    list.innerHTML = clientListHTML();
  }
  if (e.target.id === 'libSearch') {
    ui.libSearch = e.target.value;
    $('#libList').innerHTML = exerciseListHTML();
    hydrateIcons($('#libList'));
  }
  if (e.target.id === 'reminderMessage') {
    Store.settings.reminderMessage = e.target.value.trim() && e.target.value !== DEFAULT_REMINDER ? e.target.value : '';
    Store.save();
  }
  if (e.target.id === 'trainerName') {
    Store.settings.trainerName = e.target.value; Store.save();
  }
});

// ---------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------
const clientOptions = sel => Store.clients.slice().sort((a, b) => a.name.localeCompare(b.name))
  .map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.name)}</option>`).join('');

function clientForm(c) {
  const editing = !!c;
  c = c || {};
  openSheet({
    title: editing ? 'Edit client' : 'New client',
    html: `<form>
      <label class="photo-drop" style="min-height:120px">
        <span class="preview">${c.photo ? `<img ${imgAttr(c.photo)} alt="" style="max-height:120px">` : `${icon('camera')}<span>Add profile photo (optional)</span>`}</span>
        <input type="file" accept="image/*" data-image="320"><input type="hidden" name="photo" value="${c.photo || ''}">
      </label>
      <div class="field"><label>Full name *</label><input name="name" required value="${esc(c.name)}" placeholder="e.g. Alex Morgan" autocomplete="off"></div>
      <div class="field"><label>Goal</label><input name="goal" value="${esc(c.goal)}" placeholder="e.g. Lose 5 kg, first pull-up"></div>
      <div class="field-row">
        <div class="field"><label>Phone</label><input name="phone" type="tel" value="${esc(c.phone)}"></div>
        <div class="field"><label>Start date</label><input name="startDate" type="date" value="${c.startDate || today()}"></div>
      </div>
      <div class="field"><label>Email</label><input name="email" type="email" value="${esc(c.email)}"></div>
      <div class="field"><label>Notes (injuries, preferences…)</label><textarea name="notes">${esc(c.notes)}</textarea></div>
      <div class="sheet-actions">
        ${editing ? `<button type="button" class="btn btn-danger" style="flex:0 0 auto" data-action="delete-client" data-id="${c.id}">${icon('trash')}</button>` : ''}
        <button class="btn btn-primary" type="submit">${editing ? 'Save changes' : 'Add client'}</button>
      </div></form>`,
    onSubmit: async d => {
      const id = editing ? c.id : uid();
      const photo = await Cloud.uploadImage(d.photo || null, id, 'avatar-' + uid());
      const data = { name: d.name.trim(), goal: d.goal.trim(), phone: d.phone.trim(), email: d.email.trim(), startDate: d.startDate, notes: d.notes.trim(), photo };
      if (editing) {
        if (!save(() => Object.assign(Store.client(c.id), data), 'Client updated')) return false;
        refresh();
      } else {
        const nc = Store.newClient({ ...data, id });
        if (!save(s => s.clients.push(nc), `${nc.name} added`)) return false;
        location.hash = `#/client/${nc.id}`;
      }
    },
  });
}

const exerciseDatalist = () => `<datalist id="exerciseList">${allExercises().map(e => `<option value="${esc(e.name)}">`).join('')}</datalist>`;
/** Reads the exercise rows of a form. */
function readExercises(form) {
  const fd = new FormData(form);
  const [n, s, r, w] = ['ex_name', 'ex_sets', 'ex_reps', 'ex_weight'].map(k => fd.getAll(k));
  return n.map((name, i) => ({ name: name.trim(), sets: num(s[i]) ?? 0, reps: num(r[i]) ?? 0, weight: num(w[i]) ?? 0 })).filter(e => e.name);
}
const exerciseEditor = exs => `
      <div class="exercise-head"><span>Exercise</span><span>Sets</span><span>Reps</span><span>${unit()}</span><span></span></div>
      <div id="exerciseRows">${exs.map(exerciseRow).join('')}</div>
      <button type="button" class="btn btn-secondary btn-block btn-sm" data-action="add-exercise" style="margin:4px 0 16px">${icon('plus')}Add exercise</button>`;

function exerciseRow(e = {}) {
  return `<div class="exercise-row">
    <input class="input" name="ex_name" list="exerciseList" placeholder="Exercise" value="${esc(e.name)}" autocomplete="off">
    <input class="input" name="ex_sets" type="number" inputmode="numeric" min="0" placeholder="3" value="${e.sets ?? ''}">
    <input class="input" name="ex_reps" type="number" inputmode="numeric" min="0" placeholder="10" value="${e.reps ?? ''}">
    <input class="input" name="ex_weight" type="number" inputmode="decimal" min="0" step="0.5" placeholder="0" value="${e.weight ?? ''}">
    <button type="button" class="icon-btn plain" style="width:36px;height:36px" data-action="remove-exercise" aria-label="Remove exercise">${icon('x')}</button>
  </div>`;
}

// ---------- Voice logging ----------
function voiceBox() {
  return `
      <div class="voice-box">
        <div class="voice-top">
          <button type="button" class="btn ${Voice.supported ? 'btn-primary' : 'btn-secondary'} voice-btn" data-action="voice-toggle">${icon('mic')}<span>${Voice.supported ? 'Speak your sets' : 'Voice not available here'}</span></button>
          <span class="muted small voice-hint">${Voice.supported ? 'e.g. “Bench press 3 sets of 10 at 60 kilos, then squats 4 by 8 at 100”' : 'Tap the box and use your keyboard’s 🎤 dictation instead'}</span>
        </div>
        <textarea name="voiceNote" id="voiceText" rows="2" placeholder="What was said appears here. You can also type or dictate, then tap “Fill in exercises”."></textarea>
        <div class="voice-foot"><span class="muted small" id="voiceStatus"></span>
          <button type="button" class="btn btn-secondary btn-sm" data-action="voice-parse">${icon('check')}Fill in exercises</button></div>
      </div>`;
}

/** Reads the voice box and fills the exercise rows (empty rows first, then new ones). */
function fillFromVoice(quiet = false) {
  const text = ($('#voiceText')?.value || '').trim();
  if (!text) { if (!quiet) toast('Say or type your sets first', true); return 0; }
  const found = Voice.parse(text, { names: allExercises().map(e => e.name), unit: unit() });
  if (!found.length) { toast('Couldn’t find any exercises in that. Try “squats 4 by 8 at 100”.', true); return 0; }
  const rows = $('#exerciseRows');
  const rowKey = r => ['ex_name', 'ex_sets', 'ex_reps', 'ex_weight'].map(n => r.querySelector(`[name=${n}]`).value.trim().toLowerCase()).join('|');
  const filled = new Set($$('.exercise-row', rows).filter(r => r.querySelector('[name=ex_name]').value.trim()).map(rowKey));
  const added = [];
  found.forEach(e => {
    const key = [e.name.toLowerCase(), e.sets, e.reps, e.weight].join('|');
    if (filled.has(key)) return; // already filled in from an earlier pass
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
  if (added.length) toast(`Added ${added.length} exercise${added.length === 1 ? '' : 's'} from your voice note. Check them before saving.`);
  else if (!quiet) toast('Those exercises are already filled in');
  return added.length;
}

function voiceToggle() {
  const btn = $('[data-action=voice-toggle]'), box = $('#voiceText'), status = $('#voiceStatus');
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

function workoutForm(clientId, prefill) {
  const c = clientId && Store.client(clientId);
  if (!Store.clients.length) { toast('Add a client first'); return clientForm(); }
  const planned = c && c.gymPlan[dayKey(today())];
  const name = prefill?.name || (planned && !/^rest$/i.test(planned.focus) ? planned.focus : '');
  const exs = prefill?.exercises?.length ? prefill.exercises : [{}, {}, {}];
  const templates = [...Store.templates].sort((a, b) => a.name.localeCompare(b.name));
  openSheet({
    title: 'Log workout',
    wide: true,
    html: `<form>
      ${exerciseDatalist()}
      ${c ? `<input type="hidden" name="clientId" value="${c.id}">` : `<div class="field"><label>Client</label><select name="clientId" required>${clientOptions()}</select></div>`}
      <div class="field-row">
        <div class="field"><label>Workout name</label><input name="name" value="${esc(name)}" placeholder="e.g. Legs" required></div>
        <div class="field"><label>Date</label><input name="date" type="date" value="${today()}" required></div>
      </div>
      ${templates.length ? `<div class="pick-label">${icon('bookmark')}Load a template</div>
      <div class="chips-pick">${templates.map(tp => `<button type="button" data-action="load-template" data-id="${tp.id}">${esc(tp.name)}</button>`).join('')}</div>`
      : `<div class="chips-pick">${['Legs', 'Upper body', 'Push', 'Pull', 'Full body', 'Core', 'Cardio'].map(f => `<button type="button" data-action="pick-name" data-val="${f}">${f}</button>`).join('')}</div>`}
      ${voiceBox()}
      ${exerciseEditor(exs)}
      <div class="field"><label>Notes</label><input name="notes" placeholder="How did it go?"></div>
      <label class="check-field"><input type="checkbox" name="saveTemplate"><span>Also save as a template</span></label>
      <div class="sheet-actions"><button class="btn btn-primary" type="submit">${icon('check')}Save workout</button></div>
    </form>`,
    onSubmit: (d, form) => {
      const exercises = readExercises(form);
      if (!exercises.length) { toast('Add at least one exercise', true); return false; }
      Voice.stop();
      const workout = { id: uid(), date: d.date, name: d.name.trim(), notes: d.notes.trim(), exercises };
      if (d.voiceNote && d.voiceNote.trim()) workout.voiceNote = d.voiceNote.trim();
      if (!save(() => Store.client(d.clientId).workouts.push(workout))) return false;
      if (d.saveTemplate) saveAsTemplate(workout, true);
      const newPRs = prData(Store.client(d.clientId)).events.filter(e => e.workoutId === workout.id);
      if (newPRs.length === 1) celebrate(`🏆 New PR! ${newPRs[0].name} ${fmtLift(newPRs[0])}`);
      else if (newPRs.length > 1) celebrate(`🏆 ${newPRs.length} new PRs! ${newPRs.map(e => e.name).join(', ')}`);
      else toast('Workout logged 💪');
      ui.openWorkouts.add(workout.id);
      if (route().page === 'client' && route().id === d.clientId) { ui.clientTab = 'workouts'; refresh(); }
      else if (route().page === 'client') location.hash = `#/client/${d.clientId}`;
      else refresh();
    },
  });
}

function checkinForm(c) {
  const last = sortedProgress(c).pop() || {};
  openSheet({
    title: 'Add measurements',
    html: `<form>
      <div class="field"><label>Date</label><input name="date" type="date" value="${today()}" required></div>
      <div class="field-row">
        ${MEASUREMENTS.map(m => `<div class="field"><label>${m.label} (${metricUnit(m)})</label>
          <input name="${m.key}" type="number" step="0.1" min="0" inputmode="decimal" placeholder="${last[m.key] ?? ''}"></div>`).join('')}
      </div>
      <p class="muted small" style="margin-top:-4px">Fill in whatever you measured. Grey numbers show the last measurements.</p>
      <div class="sheet-actions"><button class="btn btn-primary" type="submit">${icon('check')}Save measurements</button></div>
    </form>`,
    onSubmit: d => {
      const entry = { id: uid(), date: d.date };
      let any = false;
      MEASUREMENTS.forEach(m => { const v = num(d[m.key]); entry[m.key] = v; if (v != null) any = true; });
      if (!any) { toast('Enter at least one measurement', true); return false; }
      if (!save(() => Store.client(c.id).progress.push(entry), 'Measurements saved')) return false;
      refresh();
    },
  });
}

function weeklyForm(c, ci) {
  const editing = !!ci;
  ci = ci || {};
  const rate = r => `
    <div class="rate-field">
      <div class="rate-top"><label>${r.label}</label><span class="muted small">1 ${r.low} · 5 ${r.high}</span></div>
      <div class="rate">${[1, 2, 3, 4, 5].map(n => `<label><input type="radio" name="${r.key}" value="${n}" ${+ci[r.key] === n ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div>
    </div>`;
  openSheet({
    title: editing ? 'Edit check-in' : 'Weekly check-in',
    html: `<form>
      <p class="muted" style="margin:0 0 14px">How was <b>${esc(c.name.split(' ')[0])}</b>'s week?</p>
      <div class="field-row">
        <div class="field"><label>Date</label><input name="date" type="date" value="${ci.date || today()}" required></div>
        <div class="field"><label>Weight (${unit()}, optional)</label><input name="weight" type="number" step="0.1" min="0" inputmode="decimal" value="${ci.weight ?? ''}"></div>
      </div>
      ${RATINGS.map(rate).join('')}
      <div class="field"><label>Wins this week</label><textarea name="wins" placeholder="e.g. Hit protein every day, new squat PR">${esc(ci.wins)}</textarea></div>
      <div class="field"><label>Struggles</label><textarea name="struggles" placeholder="e.g. Late nights, missed Friday's session">${esc(ci.struggles)}</textarea></div>
      <div class="field"><label>Coach notes (only you see these)</label><textarea name="coachNotes" placeholder="e.g. Reduce volume next week">${esc(ci.coachNotes)}</textarea></div>
      <div class="sheet-actions">
        ${editing ? `<button type="button" class="btn btn-danger" style="flex:0 0 auto" data-action="delete-weekly" data-id="${ci.id}" aria-label="Delete check-in">${icon('trash')}</button>` : ''}
        <button class="btn btn-primary" type="submit">${icon('check')}${editing ? 'Save changes' : 'Save check-in'}</button>
      </div>
    </form>`,
    onSubmit: d => {
      const data = { date: d.date, weight: num(d.weight), wins: d.wins.trim(), struggles: d.struggles.trim(), coachNotes: d.coachNotes.trim() };
      RATINGS.forEach(r => { data[r.key] = num(d[r.key]); });
      if (RATINGS.every(r => data[r.key] == null) && !data.wins && !data.struggles && data.weight == null) { toast('Fill in at least one rating', true); return false; }
      save(() => {
        const cl = Store.client(c.id);
        if (editing) Object.assign(cl.checkins.find(x => x.id === ci.id), data);
        else (cl.checkins ||= []).push({ id: uid(), ...data });
        // A weight given here also goes on the Progress chart (once per date)
        if (data.weight != null) {
          const p = cl.progress.find(x => x.date === data.date);
          if (p) p.weight = data.weight;
          else cl.progress.push({ id: uid(), date: data.date, ...Object.fromEntries(MEASUREMENTS.map(m => [m.key, null])), weight: data.weight });
        }
      }, editing ? 'Check-in updated' : 'Check-in saved');
      if (route().page === 'client' && route().id === c.id) ui.clientTab = 'checkins';
      refresh();
    },
  });
}

function habitForm(c, h) {
  const editing = !!h;
  h = h || { name: '', target: '' };
  const used = new Set((c.habits || []).map(x => exKey(x.name)));
  openSheet({
    title: editing ? 'Edit habit' : 'Add habit',
    html: `<form>
      ${editing ? '' : `<div class="chips-pick">${HABIT_PRESETS.filter(([n]) => !used.has(exKey(n))).map(([n, tg]) => `<button type="button" data-action="pick-habit" data-name="${esc(n)}" data-target="${esc(tg)}">${esc(n)}</button>`).join('')}</div>`}
      <div class="field"><label>Habit</label><input name="name" value="${esc(h.name)}" placeholder="e.g. Drink 2 L water" required></div>
      <div class="field"><label>Target (optional)</label><input name="target" value="${esc(h.target)}" placeholder="e.g. 2 litres"></div>
      <div class="sheet-actions">
        ${editing ? `<button type="button" class="btn btn-danger" style="flex:0 0 auto" data-action="delete-habit" data-id="${h.id}" aria-label="Delete habit">${icon('trash')}</button>` : ''}
        <button class="btn btn-primary" type="submit">${icon('check')}${editing ? 'Save habit' : 'Add habit'}</button>
      </div>
    </form>`,
    onSubmit: d => {
      const data = { name: d.name.trim(), target: d.target.trim() };
      save(() => {
        const cl = Store.client(c.id);
        if (editing) Object.assign(cl.habits.find(x => x.id === h.id), data);
        else (cl.habits ||= []).push({ id: uid(), ...data, done: [] });
      }, editing ? 'Habit saved' : `${data.name} added`);
      refresh();
    },
  });
}

function goalForm(c, g) {
  const editing = !!g;
  g = g || { type: 'weight', metric: 'waist', exercise: '', title: '', unit: '', start: null, target: null, deadline: '' };
  openSheet({
    title: editing ? 'Edit goal' : 'New goal',
    html: `<form id="goalForm">
      ${exerciseDatalist()}
      <div class="field"><label>What are you tracking?</label>
        <div class="seg seg-block goal-types">${GOAL_TYPES.map(([k, l]) => `<label><input type="radio" name="type" value="${k}" ${g.type === k ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
      <div class="field" data-for="measure"><label>Measurement</label><select name="metric">${MEASUREMENTS.filter(m => !['weight', 'bodyFat'].includes(m.key)).map(m => `<option value="${m.key}" ${g.metric === m.key ? 'selected' : ''}>${m.label}</option>`).join('')}</select></div>
      <div class="field" data-for="lift"><label>Exercise</label><input name="exercise" list="exerciseList" value="${esc(g.exercise)}" placeholder="e.g. Deadlift"></div>
      <div class="field" data-for="custom"><label>Goal</label><input name="title" value="${esc(g.type === 'custom' ? g.title : '')}" placeholder="e.g. Long run distance"></div>
      <div class="field-row">
        <div class="field"><label>Start</label><input name="start" type="number" step="any" inputmode="decimal" value="${g.start ?? ''}" required></div>
        <div class="field"><label>Target</label><input name="target" type="number" step="any" inputmode="decimal" value="${g.target ?? ''}" required></div>
      </div>
      <div class="field-row">
        <div class="field" data-for="custom"><label>Now</label><input name="current" type="number" step="any" inputmode="decimal" value="${g.current ?? ''}"></div>
        <div class="field" data-for="custom"><label>Unit</label><input name="unit" value="${esc(g.unit)}" placeholder="e.g. km, reps, mins"></div>
      </div>
      <div class="field"><label>Target date (optional)</label><input name="deadline" type="date" value="${g.deadline || ''}"></div>
      <p class="muted small goal-hint" style="margin-top:-4px"></p>
      ${editing && g.achievedAt ? `<label class="check-field"><input type="checkbox" name="keepAchieved" checked><span>Achieved ${fmtShort(g.achievedAt)} (untick to track it again)</span></label>` : ''}
      <div class="sheet-actions">
        ${editing ? `<button type="button" class="btn btn-danger" style="flex:0 0 auto" data-action="delete-goal" data-id="${g.id}" aria-label="Delete goal">${icon('trash')}</button>` : ''}
        <button class="btn btn-primary" type="submit">${icon('check')}${editing ? 'Save goal' : 'Add goal'}</button>
      </div>
    </form>`,
    onSubmit: d => {
      const data = { type: d.type, start: num(d.start), target: num(d.target), deadline: d.deadline || null };
      if (data.start == null || data.target == null) { toast('Enter a start and a target', true); return false; }
      if (data.start === data.target) { toast('The target must differ from the start', true); return false; }
      if (d.type === 'measure') data.metric = d.metric;
      if (d.type === 'lift') { data.exercise = d.exercise.trim(); if (!data.exercise) { toast('Choose an exercise', true); return false; } }
      if (d.type === 'custom') {
        Object.assign(data, { title: d.title.trim(), unit: d.unit.trim(), current: num(d.current) });
        if (!data.title) { toast('Name the goal', true); return false; }
      } else data.title = '';
      save(() => {
        const cl = Store.client(c.id);
        if (editing) {
          const goal = cl.goals.find(x => x.id === g.id);
          const changed = ['type', 'metric', 'exercise', 'target'].some(k => (goal[k] ?? null) !== (data[k] ?? null));
          Object.assign(goal, data);
          if (changed || (goal.achievedAt && !d.keepAchieved)) goal.achievedAt = null;
        } else (cl.goals ||= []).push({ id: uid(), achievedAt: null, ...data });
      }, editing ? 'Goal saved' : 'Goal added');
      refresh();
    },
  });
  // Show the fields for the chosen type, and prefill Start with the latest value
  const form = $('#goalForm');
  let startTyped = editing;
  form.elements.start.addEventListener('input', () => { startTyped = true; });
  const sync = e => {
    if (e && !['type', 'metric', 'exercise'].includes(e.target.name)) return;
    const t = form.elements.type.value;
    $$('[data-for]', form).forEach(el => (el.hidden = el.dataset.for !== t));
    const now = t === 'custom' ? null : goalCurrent(c, { type: t, metric: form.elements.metric.value, exercise: form.elements.exercise.value });
    $('.goal-hint', form).textContent = t === 'custom' ? 'Update “Now” whenever they make progress.'
      : now != null ? `Latest: ${fmtVal(now)} ${goalUnit({ type: t })}. Progress updates automatically.`
      : t === 'lift' ? 'Progress updates from the heaviest weight they log for this exercise.' : 'Progress updates from their measurements on the Progress tab.';
    if (!startTyped && now != null) form.elements.start.value = now;
  };
  form.addEventListener('change', sync);
  form.addEventListener('input', e => { if (e.target.name === 'exercise') sync(); });
  sync();
}

function photoForm(c) {
  openSheet({
    title: 'Progress photo',
    html: `<form>
      <label class="photo-drop" style="min-height:200px">
        <span class="preview">${icon('camera')}<span style="display:block;margin-top:6px">Tap to take or choose a photo</span></span>
        <input type="file" accept="image/*" data-image="1000"><input type="hidden" name="src">
      </label>
      <div class="field-row">
        <div class="field"><label>Date taken</label><input name="date" type="date" value="${today()}" required></div>
        <div class="field"><label>Note</label><input name="note" placeholder="e.g. Week 6, front"></div>
      </div>
      <div class="sheet-actions"><button class="btn btn-primary" type="submit">${icon('upload')}Save photo</button></div>
    </form>`,
    onSubmit: async d => {
      if (!d.src) { toast('Choose a photo first', true); return false; }
      const id = uid();
      const src = await Cloud.uploadImage(d.src, c.id, id);
      save(() => Store.client(c.id).photos.push({ id, date: d.date, src, note: d.note.trim() }), 'Photo saved');
      refresh();
    },
  });
}

function compareSheet(c) {
  const [a, b] = ui.photoSel.map(id => c.photos.find(p => p.id === id)).sort((x, y) => x.date.localeCompare(y.date));
  const days = Math.round((toDate(b.date) - toDate(a.date)) / 86400000);
  const fig = (p, label) => `<figure><img ${imgAttr(p.src)} alt=""><figcaption>${label}<span>${fmtLong(p.date)}${p.note ? ' · ' + esc(p.note) : ''}</span></figcaption></figure>`;
  openSheet({
    title: 'Compare',
    wide: true,
    html: `<div class="compare">${fig(a, 'Before')}${fig(b, 'After')}</div>
      <div class="compare-gap"><span class="chip accent">${icon('clock')}${days} days apart${days >= 14 ? ` (${Math.round(days / 7)} weeks)` : ''}</span></div>
      <div style="height:12px"></div>`,
  });
}

function mealForm(c, meal) {
  const m = meal || {};
  openSheet({
    title: meal ? 'Edit meal' : 'Add meal',
    html: `<form>
      <div class="field-row">
        <div class="field"><label>Meal</label><input name="name" value="${esc(m.name)}" placeholder="e.g. Breakfast" required list="mealNames"></div>
        <div class="field"><label>Time</label><input name="time" type="time" value="${m.time || '08:00'}"></div>
      </div>
      <datalist id="mealNames">${['Breakfast', 'Snack', 'Lunch', 'Pre-workout', 'Post-workout', 'Dinner', 'Before bed'].map(x => `<option value="${x}">`).join('')}</datalist>
      <div class="field"><label>Foods</label><textarea name="foods" placeholder="e.g. 3 eggs, toast, spinach">${esc(m.foods)}</textarea></div>
      <div class="field-row">
        <div class="field"><label>Calories (kcal)</label><input name="calories" type="number" min="0" inputmode="numeric" value="${m.calories ?? ''}" required></div>
        <div class="field"><label>Protein (g)</label><input name="protein" type="number" min="0" inputmode="numeric" value="${m.protein ?? ''}" required></div>
      </div>
      <div class="sheet-actions"><button class="btn btn-primary" type="submit">${icon('check')}${meal ? 'Save' : 'Add meal'}</button></div>
    </form>`,
    onSubmit: d => {
      const data = { name: d.name.trim(), time: d.time, foods: d.foods.trim(), calories: num(d.calories) || 0, protein: num(d.protein) || 0 };
      const ok = save(() => {
        const cl = Store.client(c.id);
        if (meal) Object.assign(cl.mealPlan.find(x => x.id === meal.id), data);
        else cl.mealPlan.push({ id: uid(), ...data });
      }, meal ? 'Meal updated' : 'Meal added');
      if (!ok) return false;
      refresh();
    },
  });
}

function targetsForm(c) {
  openSheet({
    title: 'Daily targets',
    html: `<form>
      <div class="field-row">
        <div class="field"><label>Calories (kcal)</label><input name="calorieTarget" type="number" min="0" value="${c.calorieTarget || ''}"></div>
        <div class="field"><label>Protein (g)</label><input name="proteinTarget" type="number" min="0" value="${c.proteinTarget || ''}"></div>
      </div>
      <div class="sheet-actions"><button class="btn btn-primary" type="submit">Save targets</button></div>
    </form>`,
    onSubmit: d => {
      if (!save(() => Object.assign(Store.client(c.id), { calorieTarget: num(d.calorieTarget) || 0, proteinTarget: num(d.proteinTarget) || 0 }), 'Targets updated')) return false;
      refresh();
    },
  });
}

function dayForm(c, day) {
  const p = c.gymPlan[day] || {};
  openSheet({
    title: DAY_NAMES[day],
    html: `<form>
      <div class="chips-pick">${['Legs', 'Upper body', 'Push', 'Pull', 'Full body', 'Core', 'Cardio', 'Rest'].map(f => `<button type="button" data-action="pick-name" data-val="${f}" data-field="focus">${f}</button>`).join('')}</div>
      <div class="field"><label>Focus</label><input name="focus" value="${esc(p.focus || '')}" placeholder="e.g. Legs" required></div>
      <div class="field"><label>Exercises / notes</label><textarea name="notes" placeholder="e.g. Squat 4×8, RDL 3×10…">${esc(p.notes || '')}</textarea></div>
      <div class="sheet-actions"><button class="btn btn-primary" type="submit">${icon('check')}Save day</button></div>
    </form>`,
    onSubmit: d => {
      if (!save(() => { Store.client(c.id).gymPlan[day] = { focus: d.focus.trim(), notes: d.notes.trim() }; }, `${DAY_NAMES[day]} updated`)) return false;
      refresh();
    },
  });
}

// ---------- Prescribed workouts ----------
function pexCard(e = {}) {
  const tr = trackOf(e);
  const f = (key, label, ph, cls = '', type = 'text') => `<label class="${cls}"><span>${label}</span><input class="input" data-f="${key}" ${type === 'number' ? 'type="number" inputmode="numeric" min="0"' : ''} placeholder="${esc(ph)}" value="${esc(e[key] ?? '')}"></label>`;
  return `<div class="pex card ${e.joined ? 'joined' : ''}" data-track="${tr}">
    <div class="pex-top">
      <span class="pex-label">A</span>
      <label class="pex-join"><input type="checkbox" data-f="joined" ${e.joined ? 'checked' : ''}><span>${icon('link')}Superset with the one above</span></label>
      <span class="pex-moves">
        <button type="button" class="icon-btn plain" data-action="pex-up" aria-label="Move up">${icon('up')}</button>
        <button type="button" class="icon-btn plain" data-action="pex-down" aria-label="Move down">${icon('down')}</button>
        <button type="button" class="icon-btn plain" data-action="pex-del" aria-label="Remove exercise">${icon('x')}</button>
      </span>
    </div>
    <input class="input pex-name" data-f="name" list="exerciseList" placeholder="Exercise" value="${esc(e.name || '')}" autocomplete="off">
    <div class="pex-grid">
      <label><span>Record</span><select class="input" data-f="track">${Object.entries(TRACKS).map(([k, t]) => `<option value="${k}" ${k === tr ? 'selected' : ''}>${t.label}</option>`).join('')}</select></label>
      ${f('sets', 'Sets', '3', '', 'number')}
      ${f('reps', 'Reps', '8-10', 'f-reps')}
      ${f('weight', `Weight (${unit()})`, '60', 'f-weight')}
      ${f('time', 'Time', '0:45', 'f-time')}
      ${f('distance', 'Metres', '500', 'f-distance', 'number')}
      ${f('tempo', 'Tempo', '3-1-1-0')}
      ${f('rest', 'Rest', '90s')}
    </div>
    <div class="rec-note"><input class="input" data-f="notes" placeholder="Coaching cues or notes" value="${esc(e.notes || '')}" maxlength="300"><button type="button" class="icon-btn plain rec-mic" data-rec="dictate" aria-label="Speak a note">${icon('mic')}</button></div>
  </div>`;
}
/** Re-letter exercise cards (A, B1, B2 …) after any change. */
function relabelPex() {
  const cards = $$('#pexList .pex');
  const groups = exerciseGroups(cards.map((el, i) => ({ joined: i > 0 && el.querySelector('[data-f=joined]').checked })));
  groups.forEach(g => g.items.forEach(x => {
    const el = cards[x.i];
    el.querySelector('.pex-label').textContent = g.kind ? `${x.label} · ${g.kind}` : x.label;
    el.classList.toggle('joined', x.i > 0 && x.e.joined);
    el.classList.toggle('in-group', !!g.kind);
  }));
}
function readPex(form) {
  return $$('.pex', form).map((el, i) => {
    const v = k => el.querySelector(`[data-f=${k}]`).value.trim();
    const e = { id: uid(), name: v('name'), track: v('track'), sets: num(v('sets')) ?? '', reps: v('reps'), weight: v('weight'), time: v('time'), distance: num(v('distance')) ?? '', tempo: v('tempo'), rest: v('rest'), notes: v('notes') };
    if (i > 0 && el.querySelector('[data-f=joined]').checked) e.joined = true;
    Object.keys(e).forEach(k => { if (e[k] === '') delete e[k]; });
    return e;
  }).filter(e => e.name).map((e, i) => (i === 0 ? (delete e.joined, e) : e));
}
function prescribedForm(c, p) {
  const editing = !!p;
  p = p || { name: '', days: [], exercises: [{}, {}, {}], notes: '' };
  const templates = [...Store.templates].sort((a, b) => a.name.localeCompare(b.name));
  const others = Store.clients.filter(x => x.id !== c.id).sort((a, b) => a.name.localeCompare(b.name));
  openSheet({
    title: editing ? 'Edit workout' : 'New workout',
    wide: true,
    html: `<form class="pw-editor">
      ${exerciseDatalist()}
      <div class="field-row">
        <div class="field"><label>Workout name</label><input name="name" value="${esc(p.name)}" placeholder="e.g. Lower body A" required></div>
        <div class="field"><label>Only on this date (optional)</label><input name="date" type="date" value="${esc(p.date || '')}"></div>
      </div>
      <div class="pick-label">${icon('calendar')}Days of the week</div>
      <div class="chips-pick day-pick">${DAYS.map(d => `<label><input type="checkbox" name="days" value="${d}" ${(p.days || []).includes(d) ? 'checked' : ''}><span>${DAY_NAMES[d].slice(0, 3)}</span></label>`).join('')}</div>
      ${templates.length ? `<div class="pick-label">${icon('bookmark')}Start from a template</div>
      <div class="chips-pick">${templates.map(tp => `<button type="button" data-action="pw-template" data-id="${tp.id}">${esc(tp.name)}</button>`).join('')}</div>` : ''}
      <div class="field"><label>Notes for the whole workout</label>
        <div class="rec-note"><textarea name="notes" rows="2" placeholder="e.g. Warm up 10 min. Keep rest strict.">${esc(p.notes || '')}</textarea><button type="button" class="icon-btn plain rec-mic" data-rec="dictate" aria-label="Speak a note">${icon('mic')}</button></div></div>
      <p class="muted small" style="margin:0 0 10px">Tick <b>Superset with the one above</b> to group exercises: 2 make a superset, 3 a tri-set, 4 or more a giant set.</p>
      <div id="pexList">${p.exercises.map(pexCard).join('')}</div>
      <button type="button" class="btn btn-secondary btn-block btn-sm" data-action="pex-add" style="margin:4px 0 16px">${icon('plus')}Add exercise</button>
      ${!editing && others.length ? `<details class="assign"><summary>${icon('users')}Also give this workout to other clients (semi-private)</summary>
        <div class="assign-list">${others.map(o => `<label><input type="checkbox" name="assign" value="${o.id}"><span>${esc(o.name)}</span></label>`).join('')}</div></details>` : ''}
      <div class="sheet-actions">
        ${editing ? `<button type="button" class="btn btn-danger" style="flex:0 0 auto" data-action="delete-pw" data-id="${p.id}" aria-label="Delete workout">${icon('trash')}</button>` : ''}
        <button class="btn btn-primary" type="submit">${icon('check')}${editing ? 'Save changes' : 'Save workout'}</button>
      </div>
    </form>`,
    onSubmit: (d, form) => {
      const exercises = readPex(form);
      if (!exercises.length) { toast('Add at least one exercise', true); return false; }
      const fd = new FormData(form);
      const data = { name: d.name.trim(), days: fd.getAll('days'), date: d.date || '', notes: d.notes.trim(), exercises, updatedAt: new Date().toISOString() };
      const assign = fd.getAll('assign');
      if (!save(() => {
        const cl = Store.client(c.id);
        cl.prescribed ||= [];
        if (editing) Object.assign(cl.prescribed.find(x => x.id === p.id), data);
        else cl.prescribed.push({ id: uid(), ...data });
        assign.forEach(id => { const o = Store.client(id); if (o) (o.prescribed ||= []).push({ id: uid(), ...structuredClone(data) }); });
      }, editing ? 'Workout updated' : assign.length ? `Workout saved for ${assign.length + 1} clients` : 'Workout saved')) return false;
      refresh();
    },
  });
  relabelPex();
}
function copyPrescribedSheet(c, p) {
  const others = Store.clients.filter(x => x.id !== c.id).sort((a, b) => a.name.localeCompare(b.name));
  if (!others.length) { toast('Add another client first'); return; }
  openSheet({
    title: 'Give to other clients',
    html: `<form>
      <p class="muted" style="margin:0 0 12px">Copy <b>${esc(p.name)}</b> to other clients, for example everyone in a semi-private group. Each gets their own copy to record and progress.</p>
      <div class="assign-list" style="margin-bottom:16px">${others.map(o => `<label><input type="checkbox" name="assign" value="${o.id}"><span>${esc(o.name)}</span></label>`).join('')}</div>
      <div class="sheet-actions"><button class="btn btn-primary" type="submit">${icon('copy')}Copy workout</button></div>
    </form>`,
    onSubmit: (d, form) => {
      const ids = new FormData(form).getAll('assign');
      if (!ids.length) { toast('Choose at least one client', true); return false; }
      if (!save(() => ids.forEach(id => { const o = Store.client(id); const copy = structuredClone(p); copy.id = uid(); copy.exercises.forEach(e => (e.id = uid())); (o.prescribed ||= []).push(copy); }), `Copied to ${ids.length} client${ids.length === 1 ? '' : 's'}`)) return false;
    },
  });
}
function startPrescribed(c, p) {
  openSheet({
    title: p.name,
    wide: true,
    html: recorderHTML(c, p),
    onSubmit: (d, form) => {
      Voice.stop();
      const w = readRecorder(form, p);
      if (!w.exercises.length) { toast('Fill in at least one set', true); return false; }
      if (!save(() => Store.client(c.id).workouts.push(w))) return false;
      const newPRs = prData(Store.client(c.id)).events.filter(e => e.workoutId === w.id);
      if (newPRs.length === 1) celebrate(`🏆 New PR! ${newPRs[0].name} ${fmtLift(newPRs[0])}`);
      else if (newPRs.length > 1) celebrate(`🏆 ${newPRs.length} new PRs! ${newPRs.map(e => e.name).join(', ')}`);
      else toast('Workout recorded 💪');
      ui.openWorkouts.add(w.id);
      ui.clientTab = 'workouts';
      refresh();
    },
  });
}

function saveAsTemplate(w, quiet = false) {
  const existing = Store.templates.find(t => exKey(t.name) === exKey(w.name));
  const exercises = w.exercises.map(({ name, sets, reps, weight }) => ({ name, sets, reps, weight }));
  save(() => {
    if (existing) existing.exercises = exercises;
    else Store.templates.push({ id: uid(), name: w.name, notes: '', exercises });
  }, quiet ? null : existing ? `Template “${w.name}” updated` : `Saved “${w.name}” as a template`);
}

function templateForm(tp) {
  const editing = !!tp;
  tp = tp || { name: '', notes: '', exercises: [{}, {}, {}] };
  openSheet({
    title: editing ? 'Edit template' : 'New template',
    wide: true,
    html: `<form>
      ${exerciseDatalist()}
      <div class="field"><label>Template name</label><input name="name" value="${esc(tp.name)}" placeholder="e.g. Push day A" required></div>
      ${exerciseEditor(tp.exercises.length ? tp.exercises : [{}, {}, {}])}
      <div class="field"><label>Notes</label><input name="notes" value="${esc(tp.notes)}" placeholder="e.g. Rest 90 s between sets"></div>
      <div class="sheet-actions">
        ${editing ? `<button type="button" class="btn btn-danger" style="flex:0 0 auto" data-action="delete-template" data-id="${tp.id}" aria-label="Delete template">${icon('trash')}</button>` : ''}
        <button class="btn btn-primary" type="submit">${icon('check')}${editing ? 'Save template' : 'Create template'}</button>
      </div>
    </form>`,
    onSubmit: (d, form) => {
      const exercises = readExercises(form);
      if (!exercises.length) { toast('Add at least one exercise', true); return false; }
      const data = { name: d.name.trim(), notes: d.notes.trim(), exercises };
      save(() => {
        if (editing) Object.assign(Store.templates.find(t => t.id === tp.id), data);
        else Store.templates.push({ id: uid(), ...data });
      }, editing ? 'Template saved' : 'Template created');
      refresh();
    },
  });
}

function libraryExerciseForm(ex) {
  const editing = !!ex;
  ex = ex || { name: ui.libSearch.trim(), category: EX_CATEGORIES.includes(ui.libCat) ? ui.libCat : 'Legs', notes: '' };
  openSheet({
    title: editing ? 'Edit exercise' : 'Add exercise',
    html: `<form>
      <div class="field"><label>Name</label><input name="name" value="${esc(ex.name)}" placeholder="e.g. Landmine press" required></div>
      <div class="field"><label>Muscle group</label><select name="category">${EX_CATEGORIES.map(c => `<option ${c === ex.category ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
      <div class="field"><label>Coaching cues</label><textarea name="notes" placeholder="e.g. Brace, ribs down, drive through the heels">${esc(ex.notes)}</textarea></div>
      <div class="sheet-actions">
        ${editing ? `<button type="button" class="btn btn-danger" style="flex:0 0 auto" data-action="delete-library-ex" data-id="${ex.id}" aria-label="Delete exercise">${icon('trash')}</button>` : ''}
        <button class="btn btn-primary" type="submit">${icon('check')}${editing ? 'Save' : 'Add exercise'}</button>
      </div>
    </form>`,
    onSubmit: d => {
      const data = { name: d.name.trim(), category: d.category, notes: d.notes.trim() };
      const clash = allExercises().find(e => exKey(e.name) === exKey(data.name) && !(editing && e.id === ex.id));
      if (clash && !clash.fromWorkouts) { toast(`${clash.name} is already in the library`, true); return false; }
      save(() => {
        if (editing) Object.assign(Store.customExercises.find(e => e.id === ex.id), data);
        else Store.customExercises.push({ id: uid(), ...data });
      }, editing ? 'Exercise saved' : `${data.name} added to your library`);
      ui.libCat = 'All';
      refresh();
    },
  });
}

function exerciseSheet(name) {
  const e = allExercises().find(x => exKey(x.name) === exKey(name)) || { name, category: 'Other' };
  const board = leaderboard(name);
  openSheet({
    title: e.name,
    html: `
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">
        <span class="chip accent">${esc(e.category)}</span>${e.custom ? '<span class="chip">Your exercise</span>' : ''}
      </div>
      ${e.notes ? `<p style="margin:0 0 16px;white-space:pre-wrap">${esc(e.notes)}</p>` : ''}
      <div class="section-title" style="margin-top:6px;font-size:16px">${icon('trophy', 'title-icon')}Client bests</div>
      <div class="list" style="margin-bottom:16px">
        ${board.length ? board.map((b, i) => `
          <a class="row" href="#/client/${b.client.id}">
            <span class="rank">${i + 1}</span>${avatar(b.client, 'sm')}
            <div class="grow"><div class="title">${esc(b.client.name)}</div><div class="sub">${relDay(b.rec.date)}</div></div>
            <b>${fmtLift(b.rec)}</b>
          </a>`).join('') : `<p class="muted" style="margin:0">No client has logged this exercise yet.</p>`}
      </div>
      ${e.custom ? `<div class="sheet-actions"><button class="btn btn-secondary" data-action="edit-library-ex" data-id="${e.id}">${icon('edit')}Edit exercise</button></div>` : ''}`,
  });
}

const PACK_PRESETS = [['Single session', 1], ['5 sessions', 5], ['10 sessions', 10], ['20 sessions', 20]];
function packageForm(c) {
  const last = [...(c.packages || [])].sort((a, b) => b.date.localeCompare(a.date))[0];
  openSheet({
    title: 'Sell package',
    html: `<form>
      <p class="muted" style="margin:0 0 14px">For <b>${esc(c.name)}</b></p>
      <div class="chips-pick">${PACK_PRESETS.map(([n, k]) => `<button type="button" data-action="pick-pack" data-name="${n}" data-sessions="${k}">${n}</button>`).join('')}</div>
      <div class="field"><label>Package name</label><input name="name" value="${esc(last?.name || '10 sessions')}" required></div>
      <div class="field-row">
        <div class="field"><label>Sessions</label><input name="sessions" type="number" min="1" inputmode="numeric" value="${last?.sessions ?? 10}" required></div>
        <div class="field"><label>Price (${esc(currency())})</label><input name="price" type="number" min="0" step="0.01" inputmode="decimal" value="${last?.price ?? ''}" required></div>
      </div>
      <div class="field"><label>Date</label><input name="date" type="date" value="${today()}" required></div>
      <label class="check-field"><input type="checkbox" name="paid" checked><span>Paid in full now</span></label>
      <div class="sheet-actions"><button class="btn btn-primary" type="submit">${icon('check')}Add package</button></div>
    </form>`,
    onSubmit: d => {
      const pack = { id: uid(), name: d.name.trim(), sessions: num(d.sessions) || 1, price: num(d.price) || 0, date: d.date };
      if (!save(() => {
        const cl = Store.client(c.id);
        (cl.packages ||= []).push(pack);
        if (d.paid && pack.price > 0) (cl.payments ||= []).push({ id: uid(), amount: pack.price, date: d.date, method: '', note: pack.name });
      }, `${pack.name} added`)) return false;
      refresh();
    },
  });
}

function paymentForm(c) {
  const owed = billing(c).owed;
  openSheet({
    title: 'Record payment',
    html: `<form>
      <p class="muted" style="margin:0 0 14px">From <b>${esc(c.name)}</b>${owed > 0 ? `. They owe <b>${money(owed)}</b>.` : ''}</p>
      <div class="field-row">
        <div class="field"><label>Amount (${esc(currency())})</label><input name="amount" type="number" min="0.01" step="0.01" inputmode="decimal" value="${owed > 0 ? owed : ''}" required></div>
        <div class="field"><label>Date</label><input name="date" type="date" value="${today()}" required></div>
      </div>
      <div class="field"><label>Method</label><select name="method">${['Card', 'Cash', 'Bank transfer', 'Other'].map(m => `<option>${m}</option>`).join('')}</select></div>
      <div class="field"><label>Note</label><input name="note" placeholder="Optional"></div>
      <div class="sheet-actions"><button class="btn btn-primary" type="submit">${icon('check')}Save payment</button></div>
    </form>`,
    onSubmit: d => {
      const amount = num(d.amount);
      if (!amount || amount <= 0) { toast('Enter an amount', true); return false; }
      if (!save(() => (Store.client(c.id).payments ||= []).push({ id: uid(), amount, date: d.date, method: d.method, note: d.note.trim() }), `Payment of ${money(amount)} saved`)) return false;
      refresh();
    },
  });
}

function sessionForm(date, clientId) {
  if (!Store.clients.length) { toast('Add a client first'); return clientForm(); }
  openSheet({
    title: 'Book session',
    html: `<form>
      <div class="field"><label>Client</label><select name="clientId" required>${clientOptions(clientId)}</select></div>
      <div class="field-row">
        <div class="field"><label>Date</label><input name="date" type="date" value="${date || today()}" required></div>
        <div class="field"><label>Time</label><input name="time" type="time" value="09:00" required></div>
      </div>
      <div class="field-row">
        <div class="field"><label>Session type</label><input name="type" placeholder="e.g. Legs" value="PT session"></div>
        <div class="field"><label>Length (mins)</label><input name="duration" type="number" min="15" step="15" value="60"></div>
      </div>
      <div class="sheet-actions"><button class="btn btn-primary" type="submit">${icon('calendar')}Book session</button></div>
    </form>`,
    onSubmit: d => {
      const s = { id: uid(), clientId: d.clientId, date: d.date, time: d.time, type: d.type.trim(), duration: num(d.duration) || 60, done: false };
      if (!save(st => st.sessions.push(s), 'Session booked')) return false;
      ui.scheduleDay = d.date;
      refresh();
    },
  });
}

// ---------- Messages ----------
function updateChatBadge() {
  const b = $('#chatBadge');
  if (!b) return;
  const n = Cloud.unread();
  b.textContent = n ? (n > 99 ? '99+' : n) : '';
}

function pageMessages() {
  const last = new Map();
  Cloud.messages.forEach(m => last.set(m.client_id, m));
  const ids = new Set([...Cloud.accounts.keys(), ...last.keys()]);
  const list = [...ids].map(id => Store.client(id)).filter(Boolean)
    .sort((a, b) => (last.get(b.id)?.created_at || '').localeCompare(last.get(a.id)?.created_at || '') || a.name.localeCompare(b.name));
  const others = Store.clients.filter(c => !ids.has(c.id)).length;
  return `
  <div class="page-head"><div><div class="eyebrow">${Cloud.unread() ? `${Cloud.unread()} unread` : 'Messages'}</div><h1 class="page-title">Chat</h1></div></div>
  <div class="list stagger">
    ${list.length ? list.map((c, i) => {
      const m = last.get(c.id), n = Cloud.unread(c.id);
      return `<a class="card row convo ${n ? 'unread' : ''}" href="#/chat/${c.id}" style="--i:${Math.min(i, 8)}">
        ${avatar(c)}
        <div class="grow"><div class="title"><span>${esc(c.name)}</span>${m ? `<small>${chatWhen(m.created_at)}</small>` : ''}</div>
          <div class="preview">${m ? `${m.sender === 'trainer' ? 'You: ' : ''}${esc(m.body)}` : Cloud.accounts.get(c.id)?.joined_at ? 'Say hello 👋' : 'Invited to the app'}</div></div>
        ${n ? `<span class="unread-count">${n}</span>` : ''}
      </a>`;
    }).join('') : empty('chat', 'No conversations yet', 'Invite a client to the app from their profile, then message them here.')}
  </div>
  ${others && list.length ? `<p class="muted small" style="margin:14px 2px">${others} client${others === 1 ? '' : 's'} not in the app yet. Invite them from their profile to message them.</p>` : ''}`;
}

function pageChat(c) {
  const acc = Cloud.accounts.get(c.id);
  return `
  <div class="chat-head">
    <a class="icon-btn" href="#/messages" aria-label="Back to chats">${icon('back')}</a>
    <a href="#/client/${c.id}" style="display:contents;color:inherit;text-decoration:none">${avatar(c)}
      <div class="grow"><div class="title">${esc(c.name)}</div><div class="sub">${acc?.joined_at ? 'Using the Track3D app' : acc ? 'Invited, not joined yet' : 'Not in the app'}</div></div></a>
  </div>
  <div class="chat-thread" id="chatThread">${chatThreadHTML(Cloud.thread(c.id), 'trainer', `Messages with ${c.name.split(' ')[0]} appear here.`)}</div>
  ${acc ? chatComposerHTML(`Message ${c.name.split(' ')[0]}…`)
    : `<div class="card app-status warn">${icon('phoneApp')}<span><b>${esc(c.name.split(' ')[0])} isn't in the app yet</b>Invite them so you can message each other.</span></div>
       <button class="btn btn-primary btn-block" data-action="client-app" data-id="${c.id}">${icon('phoneApp')}Invite to app</button>`}`;
}

function redrawThread(smooth = true) {
  const el = $('#chatThread');
  if (!el || route().page !== 'chat') return;
  const c = Store.client(route().id);
  el.innerHTML = chatThreadHTML(Cloud.thread(c.id), 'trainer', `Messages with ${c.name.split(' ')[0]} appear here.`);
  scrollChatToEnd(smooth);
}

document.addEventListener('submit', async e => {
  const form = e.target.closest('[data-chat-form]');
  if (!form || route().page !== 'chat') return;
  e.preventDefault();
  const box = form.elements.body, body = box.value.trim(), clientId = route().id;
  if (!body) return;
  box.value = ''; box.style.height = '';
  const send = Cloud.sendMessage(clientId, body);
  redrawThread();
  try { await send; } catch (err) { toast(err.message, true); if (!box.value) box.value = body; }
  redrawThread();
  box.focus();
});

/** A message arrived or was read (live). */
function onMessageEvent(m, kind) {
  const p = route();
  const c = Store.client(m.client_id);
  if (kind === 'new' && m.sender === 'client' && c) {
    if (p.page === 'chat' && p.id === m.client_id && !document.hidden) Cloud.markRead(m.client_id).then(updateChatBadge);
    else {
      toast(`💬 ${c.name.split(' ')[0]}: ${m.body.length > 60 ? m.body.slice(0, 60) + '…' : m.body}`);
      if (systemAlerts() && (document.hidden || !document.hasFocus())) {
        try { new Notification(`${c.name} · Track3D`, { body: m.body, tag: 'msg-' + m.client_id, icon: 'icon.svg' }); } catch {}
      }
    }
  }
  if (p.page === 'chat' && p.id === m.client_id) redrawThread();
  else if (['messages', 'home'].includes(p.page) && !$('#sheet').classList.contains('open')) refresh();
  updateChatBadge();
}

// While a chat is open, check for new messages now and then (in case live updates are off)
setInterval(async () => {
  if (!Cloud.user || document.hidden || !['chat', 'messages'].includes(route().page)) return;
  const before = Cloud.messages.map(m => m.id + (m.read_at || '')).join();
  await Cloud.loadMessages();
  if (Cloud.messages.map(m => m.id + (m.read_at || '')).join() === before) return;
  route().page === 'chat' ? redrawThread() : refresh();
  if (route().page === 'chat' && Cloud.unread(route().id)) Cloud.markRead(route().id);
  updateChatBadge();
}, 20000);

// ---------- Client app access ----------
function clientAppChip(c) {
  const a = Cloud.accounts.get(c.id);
  if (!a) return `<button class="chip app-chip" data-action="client-app" data-id="${c.id}">${icon('phoneApp')}Invite to app</button>`;
  return a.joined_at
    ? `<button class="chip accent app-chip" data-action="client-app" data-id="${c.id}">${icon('phoneApp')}Using the app</button>`
    : `<button class="chip warn app-chip" data-action="client-app" data-id="${c.id}">${icon('phoneApp')}Invited</button>`;
}

function clientAppSheet(c) {
  const a = Cloud.accounts.get(c.id);
  const status = !a ? `<p class="muted" style="margin:0 0 14px">Give <b>${esc(c.name.split(' ')[0])}</b> their own Track3D app: their plan, workouts, PRs, goals, habits and sessions. Your coach notes, prices and payments stay private.</p>`
    : a.joined_at ? `<div class="card app-status">${icon('check')}<span><b>Using the app</b>Joined ${fmtShort(a.joined_at.slice(0, 10))} · ${esc(a.email)}</span></div>`
    : `<div class="card app-status warn">${icon('clock')}<span><b>Invited, not joined yet</b>Link created ${fmtShort(a.invited_at.slice(0, 10))} for ${esc(a.email)}. Links expire, so send a fresh one if it has been a while.</span></div>`;
  openSheet({
    title: 'Client app',
    html: `<form>
      ${status}
      <div class="field"><label>Client's email (their login)</label><input name="email" type="email" value="${esc(a?.email || c.email || '')}" placeholder="name@example.com" required autocomplete="off"></div>
      <div class="sheet-actions"><button class="btn btn-primary" type="submit">${icon('link')}${a ? 'Create a new sign-in link' : 'Create invite link'}</button></div>
      ${a ? `<button type="button" class="btn btn-ghost btn-block btn-sm" data-action="revoke-app" data-id="${c.id}" style="margin-top:10px;color:var(--danger)">Remove their access</button>` : ''}
      <p class="muted small" style="margin:12px 0 0">You'll get a one-time link to send by WhatsApp, text or email. Tapping it signs them in${a?.joined_at ? '' : ' and asks them to choose a password'}.</p>
    </form>`,
    onSubmit: async d => {
      const email = d.email.trim();
      const { data: { session } } = await Cloud.sb.auth.getSession();
      let res, body;
      try {
        res = await fetch('/.netlify/functions/invite-client', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${session?.access_token || ''}` },
          body: JSON.stringify({ clientId: c.id, email }),
        });
        body = await res.json().catch(() => ({}));
      } catch { toast('Could not reach the invite service. Check your connection.', true); return false; }
      if (res.status === 404 && !body.error) { toast('Invites only work on the live site (Netlify), not on this preview.', true); return false; }
      if (!res.ok || !body.link) { toast(body.error || 'Could not create the link', true); return false; }
      if (!c.email) save(() => { Store.client(c.id).email = email; });
      await Cloud.loadAccounts();
      inviteLinkSheet(c, body.link, !!Cloud.accounts.get(c.id)?.joined_at);
      refresh();
      return false; // keep the sheet (now showing the link)
    },
  });
}

function inviteLinkSheet(c, link, joined) {
  const first = c.name.split(' ')[0];
  const msg = joined
    ? `Hi ${first}, here's a link to sign in to your Track3D app: ${link}`
    : `Hi ${first}, here's your own Track3D app with your plan, workouts and progress. Tap this link to set it up (it works once, so use it soon): ${link}`;
  const phone = (c.phone || '').replace(/[^\d+]/g, '');
  openSheet({
    title: joined ? 'Sign-in link ready' : 'Invite ready',
    html: `<form>
      <p class="muted" style="margin:0 0 12px">Send this to <b>${esc(c.name)}</b>. The link works once. Once they're in, they sign in with their email and password at <b>${esc(location.origin)}/client.html</b>.</p>
      <div class="field"><label>Message</label><textarea id="inviteMsg" style="min-height:120px">${esc(msg)}</textarea></div>
      <div class="remind-actions">
        <button type="button" class="btn btn-primary" data-action="send-invite" data-via="whatsapp">${icon('send')}WhatsApp</button>
        <button type="button" class="btn btn-secondary" data-action="send-invite" data-via="sms" data-phone="${esc(phone)}" ${phone ? '' : 'disabled'}>${icon('send')}Text</button>
        <button type="button" class="btn btn-secondary" data-action="send-invite" data-via="email" data-email="${esc(Cloud.accounts.get(c.id)?.email || c.email || '')}">${icon('send')}Email</button>
        <button type="button" class="btn btn-secondary" data-action="send-invite" data-via="copy">${icon('copy')}Copy</button>
      </div>
    </form>`,
  });
}

function remindSheet(s) {
  const c = Store.client(s.clientId);
  const phone = (c.phone || '').replace(/[^\d+]/g, '');
  openSheet({
    title: `Remind ${c.name.split(' ')[0]}`,
    html: `<form>
      <p class="muted" style="margin:0 0 14px">${esc(s.type || 'Session')} · ${fmtLong(s.date)} at ${esc(s.time)}${s.reminded ? ` · <span class="accent">reminded ${relDay(s.reminded).toLowerCase()}</span>` : ''}</p>
      <div class="field"><label>Message</label><textarea name="msg" id="remindMsg" style="min-height:110px">${esc(reminderText(s))}</textarea></div>
      <div class="remind-actions">
        <button type="button" class="btn btn-primary" data-action="send-reminder" data-via="sms" data-id="${s.id}" ${phone ? '' : 'disabled title="Add a phone number to this client"'}>${icon('send')}Text</button>
        <button type="button" class="btn btn-secondary" data-action="send-reminder" data-via="whatsapp" data-id="${s.id}">${icon('send')}WhatsApp</button>
        <button type="button" class="btn btn-secondary" data-action="send-reminder" data-via="email" data-id="${s.id}" ${c.email ? '' : 'disabled title="Add an email to this client"'}>${icon('send')}Email</button>
        <button type="button" class="btn btn-secondary" data-action="send-reminder" data-via="copy" data-id="${s.id}">${icon('copy')}Copy</button>
      </div>
      ${!phone || !c.email ? `<p class="muted small" style="margin:12px 0 0">${!phone && !c.email ? 'No phone or email saved' : !phone ? 'No phone number saved' : 'No email saved'} for ${esc(c.name)}. Add ${!phone && !c.email ? 'them' : 'it'} in their profile.</p>` : ''}
      <button type="button" class="btn btn-ghost btn-block btn-sm" data-action="ics-one" data-id="${s.id}" style="margin-top:10px">${icon('calendar')}Add this session to my calendar</button>
    </form>`,
  });
}

function quickAdd() {
  const clientId = route().page === 'client' ? route().id : null;
  const opt = (action, ic, title, sub) => `<button class="row" style="width:100%;text-align:left" data-action="${action}" ${clientId ? `data-id="${clientId}"` : ''}>
    <div class="stat-icon" style="width:46px;height:46px;border-radius:14px;display:grid;place-items:center;background:var(--accent-soft);color:var(--accent)">${icon(ic)}</div>
    <div class="grow"><div class="title">${title}</div><div class="sub">${sub}</div></div><span class="chev">${icon('chevron')}</span></button>`;
  openSheet({
    title: 'Quick add',
    html: `<div class="list stagger" style="padding-bottom:8px">
      ${opt('log-workout', 'dumbbell', 'Log workout', 'Exercises, sets, reps & weight')}
      ${opt('voice-workout', 'mic', 'Log workout by voice', 'Say your sets, reps and weights')}
      ${opt('add-session', 'calendar', 'Book session', 'Add to your schedule')}
      ${opt('add-client', 'users', 'Add client', 'Create a new client profile')}
      ${opt('go-library', 'book', 'Templates & exercises', 'Your workout library')}
      ${clientId ? opt('add-weekly', 'smile', 'Weekly check-in', 'Energy, sleep, mood & wins') : ''}
      ${clientId ? opt('add-checkin', 'scale', 'Add measurements', 'Weight, body fat & sizes') : ''}
      ${clientId ? opt('add-habit', 'flame', 'Add habit', 'A daily habit to track') : ''}
      ${clientId ? opt('add-goal', 'target', 'Add goal', 'A target with a progress bar') : ''}
      ${clientId ? opt('add-photo', 'camera', 'Progress photo', 'Upload a new picture') : ''}
      ${clientId ? opt('add-payment', 'wallet', 'Record payment', 'Money received from this client') : ''}
    </div>`,
  });
}

// ---------------------------------------------------------------------------
// Backup
// ---------------------------------------------------------------------------
function exportBackup() {
  const blob = new Blob([JSON.stringify(Store.state, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `track3d-backup-${today()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('Backup downloaded');
}
function importBackup(file) {
  if (!file) return;
  const r = new FileReader();
  r.onload = () => {
    try {
      const data = JSON.parse(r.result);
      if (!Array.isArray(data.clients) || !Array.isArray(data.sessions)) throw new Error('bad file');
      data.settings = { trainerName: 'Coach', unit: 'kg', ...(data.settings || {}) };
      Store.state = data;
      Store.save();
      toast('Backup restored');
      refresh();
    } catch { toast('That file is not a valid backup', true); }
  };
  r.readAsText(file);
}

// ---------------------------------------------------------------------------
// Click actions (event delegation)
// ---------------------------------------------------------------------------
const currentClient = () => Store.client(route().id);
const actions = {
  'close-sheet': closeSheet,
  'quick-add': quickAdd,
  back: () => (ui.navigated ? history.back() : (location.hash = '#/clients')),
  'open-client': el => (location.hash = `#/client/${el.dataset.id}`),
  'add-client': () => clientForm(),
  'edit-client': el => clientForm(Store.client(el.dataset.id)),
  'delete-client': el => {
    const c = Store.client(el.dataset.id);
    confirmSheet('Delete client?', `This permanently removes <b>${esc(c.name)}</b> and all their workouts, progress, photos and sessions.`, 'Delete client', () => {
      save(s => { s.clients = s.clients.filter(x => x.id !== c.id); s.sessions = s.sessions.filter(x => x.clientId !== c.id); }, `${c.name} deleted`);
      location.hash = '#/clients';
    });
  },
  'log-workout': el => workoutForm(el.dataset.id || (route().page === 'client' ? route().id : null)),
  'repeat-workout': el => {
    const w = currentClient().workouts.find(x => x.id === el.dataset.id);
    workoutForm(currentClient().id, w);
  },
  'add-exercise': () => {
    const rows = $('#exerciseRows');
    rows.insertAdjacentHTML('beforeend', exerciseRow());
    hydrateIcons(rows);
    rows.lastElementChild.querySelector('input').focus();
  },
  'remove-exercise': el => {
    const row = el.closest('.exercise-row');
    if ($$('.exercise-row').length > 1) row.remove(); else row.querySelectorAll('input').forEach(i => (i.value = ''));
  },
  'pick-name': el => { const input = el.closest('form').querySelector(`[name="${el.dataset.field || 'name'}"]`); input.value = el.dataset.val; },
  'toggle-workout': el => {
    const card = el.closest('.workout');
    card.classList.toggle('open');
    card.classList.contains('open') ? ui.openWorkouts.add(el.dataset.id) : ui.openWorkouts.delete(el.dataset.id);
  },
  'delete-workout': el => confirmSheet('Delete workout?', 'This workout will be removed from the history.', 'Delete', () => {
    save(() => { const c = currentClient(); c.workouts = c.workouts.filter(w => w.id !== el.dataset.id); }, 'Workout deleted');
    refresh();
  }),
  tab: el => switchTab(el.dataset.tab),
  'toggle-prs': () => { ui.allPRs = !ui.allPRs; refreshTab(); },
  metric: el => { ui.metric = el.dataset.metric; refreshTab(); },
  'add-checkin': el => checkinForm(Store.client(el.dataset.id || route().id)),
  'delete-checkin': el => confirmSheet('Delete measurements?', 'These measurements will be removed.', 'Delete', () => {
    save(() => { const c = currentClient(); c.progress = c.progress.filter(p => p.id !== el.dataset.id); }, 'Measurements deleted');
    refresh();
  }),
  'add-weekly': el => weeklyForm(Store.client(el.dataset.id || route().id)),
  'edit-weekly': el => { const c = currentClient(); weeklyForm(c, c.checkins.find(x => x.id === el.dataset.id)); },
  'delete-weekly': el => confirmSheet('Delete check-in?', 'This weekly check-in will be removed.', 'Delete', () => {
    save(() => { const c = currentClient(); c.checkins = c.checkins.filter(x => x.id !== el.dataset.id); }, 'Check-in deleted');
    refresh();
  }),
  'add-goal': el => goalForm(Store.client(el.dataset.id || route().id)),
  'edit-goal': el => { const c = currentClient(); goalForm(c, c.goals.find(g => g.id === el.dataset.id)); },
  'delete-goal': el => confirmSheet('Delete goal?', 'This goal will be removed.', 'Delete', () => {
    save(() => { const c = currentClient(); c.goals = c.goals.filter(g => g.id !== el.dataset.id); }, 'Goal deleted');
    refresh();
  }),
  'add-habit': el => habitForm(Store.client(el.dataset.id || route().id)),
  'edit-habit': el => { const c = currentClient(); habitForm(c, c.habits.find(h => h.id === el.dataset.id)); },
  'pick-habit': el => { const f = el.closest('form').elements; f.name.value = el.dataset.name; f.target.value = el.dataset.target; },
  'toggle-habit': el => {
    const c = currentClient(), h = c.habits.find(x => x.id === el.dataset.id), d = el.dataset.day;
    const before = habitStats(h).cur;
    save(() => { h.done = (h.done || []).includes(d) ? h.done.filter(x => x !== d) : [...(h.done || []), d]; });
    const st = habitStats(h);
    if (st.cur > before && [7, 14, 21, 30, 50, 100].includes(st.cur)) celebrate(`🔥 ${st.cur}-day streak! ${c.name.split(' ')[0]}: ${h.name}`);
    refreshTab();
  },
  'delete-habit': el => confirmSheet('Delete habit?', 'This habit and its history will be removed.', 'Delete', () => {
    save(() => { const c = currentClient(); c.habits = c.habits.filter(h => h.id !== el.dataset.id); }, 'Habit deleted');
    refresh();
  }),
  'add-photo': el => photoForm(Store.client(el.dataset.id || route().id)),
  'select-photo': el => {
    const id = el.dataset.id, i = ui.photoSel.indexOf(id);
    if (i >= 0) ui.photoSel.splice(i, 1);
    else { ui.photoSel.push(id); if (ui.photoSel.length > 2) ui.photoSel.shift(); }
    refreshTab();
  },
  'clear-photo-sel': () => { ui.photoSel = []; refreshTab(); },
  'compare-photos': () => compareSheet(currentClient()),
  'delete-photo': el => confirmSheet('Delete photo?', 'This progress photo will be permanently removed.', 'Delete', () => {
    save(() => { const c = currentClient(); c.photos = c.photos.filter(p => p.id !== el.dataset.id); }, 'Photo deleted');
    ui.photoSel = [];
    refresh();
  }),
  'add-meal': el => mealForm(Store.client(el.dataset.id)),
  'edit-meal': el => { const c = currentClient(); mealForm(c, c.mealPlan.find(m => m.id === el.dataset.id)); },
  'delete-meal': el => {
    save(() => { const c = currentClient(); c.mealPlan = c.mealPlan.filter(m => m.id !== el.dataset.id); }, 'Meal removed');
    refreshTab();
  },
  'edit-targets': el => targetsForm(Store.client(el.dataset.id)),
  'edit-day': el => dayForm(currentClient(), el.dataset.day),
  'add-session': el => sessionForm(el.dataset.day || (route().page === 'schedule' ? ui.scheduleDay : today()), el.dataset.id),
  'toggle-session': el => {
    const s = Store.sessions.find(x => x.id === el.dataset.id);
    save(() => { s.done = !s.done; });
    if (s.done) {
      const c = Store.client(s.clientId), b = billing(c);
      const first = c.name.split(' ')[0];
      toast(!b.active ? 'Session complete ✓'
        : b.left > 0 ? `Session complete ✓ ${first} has ${b.left} left`
        : `Session complete ✓ ${first} has no sessions left`, b.active && b.left < 0);
    }
    refresh();
  },
  'delete-session': el => confirmSheet('Cancel session?', 'This session will be removed from the schedule.', 'Remove', () => {
    save(st => { st.sessions = st.sessions.filter(x => x.id !== el.dataset.id); }, 'Session removed');
    refresh();
  }),
  'pick-day': el => {
    ui.scheduleDay = el.dataset.day;
    const strip = $('#dayStrip'), left = strip.scrollLeft;
    refresh();
    $('#dayStrip').scrollLeft = left;
  },
  'biz-month': el => { ui.bizMonth = shiftMonth(ui.bizMonth, +el.dataset.n); refresh(); },
  'open-client-tab': el => { ui.lastClientId = el.dataset.id; ui.clientTab = el.dataset.tab; ui.photoSel = []; ui.openWorkouts.clear(); location.hash = `#/client/${el.dataset.id}`; },
  'lib-tab': el => { ui.libTab = el.dataset.tab; refresh(); },
  'lib-cat': el => {
    ui.libCat = el.dataset.cat;
    $$('[data-action=lib-cat]').forEach(b => b.classList.toggle('active', b === el));
    $('#libList').innerHTML = exerciseListHTML();
    hydrateIcons($('#libList'));
  },
  'go-library': () => { closeSheet(); location.hash = '#/library'; },
  'add-starters': () => { save(() => Store.templates.push(...starterTemplates()), 'Starter templates added'); refresh(); },
  'add-template': () => templateForm(),
  'edit-template': el => templateForm(Store.templates.find(t => t.id === el.dataset.id)),
  'use-template': el => workoutForm(null, Store.templates.find(t => t.id === el.dataset.id)),
  'delete-template': el => {
    const tp = Store.templates.find(t => t.id === el.dataset.id);
    confirmSheet('Delete template?', `“${esc(tp.name)}” will be removed. Workouts already logged stay.`, 'Delete', () => {
      save(s => { s.settings.templates = Store.templates.filter(t => t.id !== tp.id); }, 'Template deleted');
      refresh();
    });
  },
  'load-template': el => {
    const tp = Store.templates.find(t => t.id === el.dataset.id), form = el.closest('form');
    form.elements.name.value = tp.name;
    const rows = $('#exerciseRows');
    rows.innerHTML = tp.exercises.map(exerciseRow).join('');
    hydrateIcons(rows);
    $$('[data-action=load-template]', form).forEach(b => b.classList.toggle('on', b === el));
  },
  'voice-toggle': () => voiceToggle(),
  'voice-parse': () => fillFromVoice(),
  'voice-workout': el => { workoutForm(el.dataset.id || (route().page === 'client' ? route().id : null)); if (Voice.supported) voiceToggle(); else setTimeout(() => $('#voiceText')?.focus(), 300); },
  'workout-to-template': el => saveAsTemplate(currentClient().workouts.find(w => w.id === el.dataset.id)),
  'add-library-ex': () => libraryExerciseForm(),
  'edit-library-ex': el => libraryExerciseForm(Store.customExercises.find(e => e.id === el.dataset.id)),
  'delete-library-ex': el => {
    const ex = Store.customExercises.find(e => e.id === el.dataset.id);
    confirmSheet('Delete exercise?', `“${esc(ex.name)}” will be removed from your library. Logged workouts are not changed.`, 'Delete', () => {
      save(s => { s.settings.exercises = Store.customExercises.filter(e => e.id !== ex.id); }, 'Exercise deleted');
      refresh();
    });
  },
  'open-exercise': el => exerciseSheet(el.dataset.name),
  'new-pw': el => prescribedForm(Store.client(el.dataset.id || route().id)),
  'edit-pw': el => { const c = currentClient(); prescribedForm(c, c.prescribed.find(p => p.id === el.dataset.id)); },
  'start-pw': el => { const c = currentClient(); startPrescribed(c, c.prescribed.find(p => p.id === el.dataset.id)); },
  'copy-pw': el => { const c = currentClient(); copyPrescribedSheet(c, c.prescribed.find(p => p.id === el.dataset.id)); },
  'delete-pw': el => {
    const c = currentClient(), p = c.prescribed.find(x => x.id === el.dataset.id);
    confirmSheet('Delete this workout?', `${esc(p.name)} will be removed from ${esc(c.name.split(' ')[0])}'s plan. Workouts already recorded are kept.`, 'Delete', () => {
      save(() => { Store.client(c.id).prescribed = c.prescribed.filter(x => x.id !== p.id); }, 'Workout deleted');
      refresh();
    });
  },
  'pex-add': () => { $('#pexList').insertAdjacentHTML('beforeend', pexCard()); hydrateIcons($('#pexList')); relabelPex(); $$('#pexList .pex-name').pop().focus(); },
  'pex-del': el => { const cards = $$('#pexList .pex'); if (cards.length > 1) el.closest('.pex').remove(); else cards[0].querySelectorAll('input').forEach(i => (i.type === 'checkbox' ? (i.checked = false) : (i.value = ''))); relabelPex(); },
  'pex-up': el => { const card = el.closest('.pex'); if (card.previousElementSibling) card.previousElementSibling.before(card); relabelPex(); },
  'pex-down': el => { const card = el.closest('.pex'); if (card.nextElementSibling) card.nextElementSibling.after(card); relabelPex(); },
  'pw-template': el => {
    const tp = Store.templates.find(t => t.id === el.dataset.id);
    const list = $('#pexList');
    if ($$('.pex-name', list).every(i => !i.value.trim())) list.innerHTML = '';
    list.insertAdjacentHTML('beforeend', tp.exercises.map(e => pexCard({ name: e.name, sets: e.sets, reps: e.reps, weight: e.weight || '' })).join(''));
    hydrateIcons(list);
    relabelPex();
    const nameInput = $('#sheetBody [name=name]');
    if (!nameInput.value.trim()) nameInput.value = tp.name;
    toast(`Loaded ${tp.name}`);
  },
  'client-app': el => clientAppSheet(Store.client(el.dataset.id)),
  'send-invite': async el => {
    const msg = $('#inviteMsg').value.trim(), enc = encodeURIComponent(msg), via = el.dataset.via;
    if (via === 'copy') {
      try { await navigator.clipboard.writeText(msg); toast('Copied. Paste it into any app.'); } catch { toast('Could not copy. Select the text and copy it instead.', true); }
      return;
    }
    if (via === 'whatsapp') window.open(`https://wa.me/?text=${enc}`, '_blank', 'noopener');
    if (via === 'sms') location.href = `sms:${el.dataset.phone}${/iPhone|iPad|Mac/.test(navigator.userAgent) ? '&' : '?'}body=${enc}`;
    if (via === 'email') location.href = `mailto:${encodeURIComponent(el.dataset.email || '')}?subject=${encodeURIComponent('Your Track3D app')}&body=${enc}`;
  },
  'revoke-app': el => {
    const c = Store.client(el.dataset.id);
    confirmSheet('Remove app access?', `${esc(c.name)} will no longer be able to see anything in the client app. You can invite them again later.`, 'Remove access', async () => {
      const { error } = await Cloud.sb.from('client_accounts').delete().eq('client_id', c.id);
      if (error) { toast(error.message, true); return; }
      await Cloud.loadAccounts();
      toast('Access removed');
      refresh();
    });
  },
  remind: el => remindSheet(Store.sessions.find(x => x.id === el.dataset.id)),
  'send-reminder': async el => {
    const s = Store.sessions.find(x => x.id === el.dataset.id), c = Store.client(s.clientId);
    const msg = $('#remindMsg').value.trim();
    const phone = (c.phone || '').replace(/[^\d+]/g, '');
    const enc = encodeURIComponent(msg);
    const via = el.dataset.via;
    if (via === 'copy') {
      try { await navigator.clipboard.writeText(msg); } catch { toast('Could not copy. Select the text and copy it instead.', true); return; }
    }
    if (via === 'sms') location.href = `sms:${phone}${/iPhone|iPad|Mac/.test(navigator.userAgent) ? '&' : '?'}body=${enc}`;
    if (via === 'whatsapp') window.open(`https://wa.me/?text=${enc}`, '_blank', 'noopener');
    if (via === 'email') location.href = `mailto:${encodeURIComponent(c.email)}?subject=${encodeURIComponent(`Session reminder: ${whenText(s.date)} at ${s.time}`)}&body=${enc}`;
    save(() => { s.reminded = today(); }, via === 'copy' ? 'Copied. Paste it into any app.' : `Marked ${c.name.split(' ')[0]} as reminded`);
    closeSheet();
    refresh();
  },
  'export-ics': () => {
    const list = Store.sessions.filter(s => Store.client(s.clientId) && isUpcoming(s)).sort((a, b) => sessionStart(a) - sessionStart(b));
    if (!list.length) { toast('No upcoming sessions to add'); return; }
    downloadFile(`track3d-sessions-${today()}.ics`, icsText(list), 'text/calendar');
    toast(`${list.length} session${list.length === 1 ? '' : 's'} ready: open the file to add them to your calendar`);
  },
  'ics-one': el => {
    const s = Store.sessions.find(x => x.id === el.dataset.id);
    downloadFile(`track3d-session-${s.date}.ics`, icsText([s]), 'text/calendar');
    toast('Open the file to add it to your calendar');
  },
  'set-notify': async el => {
    if (el.dataset.val === 'Off') { localStorage.setItem(NOTIFY_KEY, '0'); refresh(); return; }
    localStorage.setItem(NOTIFY_KEY, '1');
    if ('Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch { /* ignore */ } }
    toast(`You'll be alerted ${reminderLead()} min before sessions while Track3D is open`);
    refresh();
    checkSessionAlerts();
  },
  'set-lead': el => { Store.settings.reminderLead = +el.dataset.val; Store.save(); refresh(); },
  'add-package': el => packageForm(Store.client(el.dataset.id)),
  'add-payment': el => paymentForm(Store.client(el.dataset.id)),
  'pick-pack': el => {
    const f = el.closest('form').elements;
    f.name.value = el.dataset.name;
    f.sessions.value = el.dataset.sessions;
    f.price.focus();
  },
  'delete-package': el => confirmSheet('Delete package?', 'The sessions and price of this package will be removed. Payments stay.', 'Delete', () => {
    save(() => { const c = currentClient(); c.packages = (c.packages || []).filter(p => p.id !== el.dataset.id); }, 'Package deleted');
    refresh();
  }),
  'delete-payment': el => confirmSheet('Delete payment?', 'This payment will be removed from the history.', 'Delete', () => {
    save(() => { const c = currentClient(); c.payments = (c.payments || []).filter(p => p.id !== el.dataset.id); }, 'Payment deleted');
    refresh();
  }),
  'set-currency': el => { Store.settings.currency = el.dataset.val; Store.save(); refresh(); },
  'set-unit': el => { Store.settings.unit = el.dataset.unit; Store.save(); refresh(); },
  export: exportBackup,
  'sign-out': () => Auth.signOut(),
  'reset-demo': () => confirmSheet('Reset to example data?', 'All your current data will be replaced with the demo clients. Export a backup first if you want to keep it.', 'Reset', () => {
    Store.resetToExamples(); toast('Example data restored'); refresh();
  }),
  'clear-all': () => confirmSheet('Delete all data?', 'Every client, workout, photo and session will be permanently deleted from this browser.', 'Delete everything', () => {
    Store.clearAll(); toast('All data deleted'); refresh();
  }),
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const fn = actions[el.dataset.action];
  if (!fn) return;
  e.preventDefault();
  e.stopPropagation();
  fn(el, e);
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
hydrateIcons(document);
Auth.boot();
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkSessionAlerts(); });

// Workout editor: show the right boxes for what's recorded, and keep group letters up to date
document.addEventListener('change', e => {
  const card = e.target.closest('.pex');
  if (!card) return;
  if (e.target.dataset.f === 'track') card.dataset.track = e.target.value;
  if (e.target.dataset.f === 'joined') relabelPex();
});
