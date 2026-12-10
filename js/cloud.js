// ---------------------------------------------------------------------------
// Supabase: sign-in, loading data, background saving and photo storage.
// ---------------------------------------------------------------------------
const LEGACY_KEY = 'pt-client-manager-v1'; // data saved by the browser-only version
const BUCKET = 'photos';
const PAGE = 1000;

const Cloud = {
  sb: null,
  user: null,
  synced: null,       // snapshot of what the server has
  timer: null,
  busy: false,
  again: false,
  failed: false,
  lastLoad: 0,
  urls: new Map(),    // storage path -> { url, exp }
  accounts: new Map(), // client id -> { email, invited_at, joined_at } (client app access)
  messages: [],        // recent messages with clients, oldest first
  channel: null,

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

  // ---------- Loading ----------
  async fetchAll(table, columns) {
    const rows = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await this.sb.from(table).select(columns).order('id').range(from, from + PAGE - 1);
      if (error) throw error;
      rows.push(...data);
      if (data.length < PAGE) return rows;
    }
  },

  async loadRemote() {
    const [clients, sessions, settings] = await Promise.all([
      this.fetchAll('clients', 'id,data'),
      this.fetchAll('sessions', 'id,data'),
      this.sb.from('trainer_settings').select('data').maybeSingle(),
    ]);
    if (settings.error) throw settings.error;
    return {
      isNew: !clients.length && !sessions.length && !settings.data,
      state: {
        version: 1,
        settings: { trainerName: 'Coach', unit: 'kg', ...(settings.data?.data || {}) },
        clients: clients.map(r => r.data),
        sessions: sessions.map(r => r.data),
      },
    };
  },

  /** Which clients have access to the client app. Optional: missing before the client-app database step. */
  async loadAccounts() {
    try {
      const { data, error } = await this.sb.from('client_accounts').select('client_id,email,invited_at,joined_at');
      if (error) throw error;
      this.accounts = new Map(data.map(a => [a.client_id, a]));
    } catch (e) { console.info('Client app not set up yet:', e.message || e); this.accounts = new Map(); }
  },

  /**
   * Merge what clients logged in their app (workouts, check-ins, habits…) into
   * their records, save, then clear those entries. Returns a summary per client.
   */
  async mergeEntries() {
    let rows;
    try {
      const { data, error } = await this.sb.from('client_entries').select('id,client_id,kind,data,created_at').order('created_at').limit(1000);
      if (error) throw error;
      rows = data;
    } catch (e) { console.info('No client entries:', e.message || e); return []; }
    if (!rows.length) return [];
    const byClient = new Map();
    const removed = new Set(rows.filter(r => r.kind === 'remove').map(r => r.data?.target));
    rows.forEach(r => {
      const c = Store.client(r.client_id);
      if (c && applyEntry(c, r.kind, r.data) && r.kind !== 'remove' && !removed.has(r.data.id)) (byClient.get(c) || byClient.set(c, []).get(c)).push(r);
    });
    try { await this.flush({ throwOnError: true }); } catch { return []; } // entries stay and merge next time
    const ids = rows.map(r => r.id);
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await this.sb.from('client_entries').delete().in('id', ids.slice(i, i + 200));
      if (error) console.warn('Could not clear client entries', error); // harmless: merging again changes nothing
    }
    return [...byClient].map(([c, list]) => ({ client: c, entries: list }));
  },

  // ---------- Messages ----------
  async loadMessages() {
    try {
      const { data, error } = await this.sb.from('messages').select('id,client_id,sender,body,created_at,read_at').order('created_at', { ascending: false }).limit(2000);
      if (error) throw error;
      this.messages = data.reverse();
    } catch (e) { console.info('Messages not set up yet:', e.message || e); this.messages = []; }
  },
  thread(clientId) { return this.messages.filter(m => m.client_id === clientId); },
  unread(clientId) { return this.messages.filter(m => m.sender === 'client' && !m.read_at && (!clientId || m.client_id === clientId)).length; },
  addMessage(m) {
    const i = this.messages.findIndex(x => x.id === m.id);
    if (i >= 0) { this.messages[i] = { ...this.messages[i], ...m }; return false; }
    this.messages.push(m);
    return true;
  },
  async sendMessage(clientId, body) {
    const temp = { id: 'tmp-' + uid(), client_id: clientId, sender: 'trainer', body, created_at: new Date().toISOString(), read_at: null, pending: true };
    this.messages.push(temp);
    const { data, error } = await this.sb.from('messages').insert({ owner: this.user.id, client_id: clientId, sender: 'trainer', body }).select('id,client_id,sender,body,created_at,read_at').single();
    this.messages = this.messages.filter(m => m !== temp);
    if (error) throw new Error(/fetch|network/i.test(error.message) ? 'Not sent: no connection.' : error.message);
    this.addMessage(data);
    return data;
  },
  async markRead(clientId) {
    const ids = this.messages.filter(m => m.client_id === clientId && m.sender === 'client' && !m.read_at).map(m => m.id);
    if (!ids.length) return;
    const now = new Date().toISOString();
    this.messages.forEach(m => { if (ids.includes(m.id)) m.read_at = now; });
    const { error } = await this.sb.from('messages').update({ read_at: now }).in('id', ids);
    if (error) console.warn('Could not mark messages read', error);
  },
  /** Live updates: new messages and read receipts. */
  listen(onChange) {
    if (this.channel || !this.sb.channel) return;
    this.channel = this.sb.channel('messages-' + this.user.id)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, ({ new: m }) => { if (this.addMessage(m)) onChange(m, 'new'); })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages' }, ({ new: m }) => { this.addMessage(m); onChange(m, 'update'); })
      .subscribe();
  },

  /** True if this sign-in belongs to a client rather than a trainer. */
  async isClientUser() {
    try {
      const { data, error } = await this.sb.rpc('is_client_user');
      return !error && data === true;
    } catch { return false; }
  },

  /** Load the signed-in user's data. Sets up a new account on first sign-in. */
  async open(user, onStep) {
    this.user = user;
    const [{ isNew, state }] = await Promise.all([this.loadRemote(), this.loadAccounts(), this.loadMessages()]);
    this.lastLoad = Date.now();
    if (!isNew) {
      Store.state = state;
      this.synced = this.snapshot(state);
      return { imported: 0, fromClients: await this.mergeEntries() };
    }
    // First sign-in: bring over data saved by the browser-only version, or start with examples.
    let legacy = null;
    try { legacy = JSON.parse(localStorage.getItem(LEGACY_KEY) || 'null'); } catch { legacy = null; }
    const fresh = legacy && Array.isArray(legacy.clients) ? legacy : seedData();
    fresh.settings = { trainerName: 'Coach', unit: 'kg', ...(fresh.settings || {}) };
    const signupName = (user.user_metadata?.trainer_name || '').trim();
    if (signupName && (!legacy || fresh.settings.trainerName === 'Coach')) fresh.settings.trainerName = signupName;
    onStep?.(legacy ? 'Moving your clients and photos to the cloud…' : 'Setting up your account…');
    for (const c of fresh.clients) {
      c.photo = await this.uploadImage(c.photo, c.id, 'avatar-' + uid());
      for (const p of c.photos || []) p.src = await this.uploadImage(p.src, c.id, p.id);
    }
    Store.state = fresh;
    this.synced = this.snapshot({ settings: null, clients: [], sessions: [] });
    await this.flush({ throwOnError: true });
    if (legacy) localStorage.removeItem(LEGACY_KEY);
    return { imported: legacy ? fresh.clients.length : 0 };
  },

  /** Re-load from the server (e.g. changes made on another device). */
  async reload() {
    if (!this.user || this.dirty()) return false;
    const [{ state }] = await Promise.all([this.loadRemote(), this.loadAccounts(), this.loadMessages()]);
    if (this.dirty()) return false; // a change was made while loading
    Store.state = state;
    this.synced = this.snapshot(state);
    this.lastLoad = Date.now();
    this.fromClients = await this.mergeEntries();
    return true;
  },

  reset() {
    clearTimeout(this.timer);
    this.timer = null;
    this.user = null;
    this.synced = null;
    this.failed = false;
    this.urls.clear();
    this.accounts = new Map();
    this.messages = [];
    if (this.channel) { this.sb.removeChannel(this.channel); this.channel = null; }
    Store.state = null;
  },

  // ---------- Saving ----------
  snapshot(state) {
    const paths = new Set();
    const addPath = ref => { if (ref && !/^(data:|https?:|blob:)/.test(ref)) paths.add(ref); };
    state.clients.forEach(c => { addPath(c.photo); (c.photos || []).forEach(p => addPath(p.src)); });
    return {
      settings: state.settings ? JSON.stringify(state.settings) : null,
      clients: new Map(state.clients.map(c => [c.id, JSON.stringify(c)])),
      sessions: new Map(state.sessions.map(s => [s.id, JSON.stringify(s)])),
      paths,
    };
  },

  dirty() { return !!this.timer || this.busy || this.failed; },

  schedule() {
    if (!this.user) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, 350);
    setSyncBadge('saving');
  },

  async flush({ throwOnError = false } = {}) {
    clearTimeout(this.timer); this.timer = null;
    if (!this.user || !Store.state) return;
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    setSyncBadge('saving');
    const owner = this.user.id, now = new Date().toISOString();
    const cur = this.snapshot(Store.state), old = this.synced;
    const changed = (a, b) => [...a].filter(([id, json]) => b.get(id) !== json);
    const removed = (a, b) => [...a.keys()].filter(id => !b.has(id));
    const check = ({ error }) => { if (error) throw error; };
    try {
      const upClients = changed(cur.clients, old.clients).map(([id, j]) => ({ owner, id, data: JSON.parse(j), updated_at: now }));
      const upSessions = changed(cur.sessions, old.sessions).map(([id, j]) => { const data = JSON.parse(j); return { owner, id, client_id: data.clientId, data, updated_at: now }; });
      const delSessions = removed(old.sessions, cur.sessions);
      const delClients = removed(old.clients, cur.clients);
      if (upClients.length) check(await this.sb.from('clients').upsert(upClients));
      if (upSessions.length) check(await this.sb.from('sessions').upsert(upSessions));
      if (delSessions.length) check(await this.sb.from('sessions').delete().eq('owner', owner).in('id', delSessions));
      if (delClients.length) check(await this.sb.from('clients').delete().eq('owner', owner).in('id', delClients));
      if (cur.settings !== old.settings) check(await this.sb.from('trainer_settings').upsert({ owner, data: JSON.parse(cur.settings), updated_at: now }));
      // Remove photos that are no longer used by any client
      const unused = [...old.paths].filter(p => !cur.paths.has(p));
      if (unused.length) await this.sb.storage.from(BUCKET).remove(unused);
      this.synced = cur;
      this.failed = false;
      setSyncBadge(this.again ? 'saving' : 'saved');
    } catch (e) {
      console.error('Save failed', e);
      this.failed = true;
      setSyncBadge('error');
      if (throwOnError) { this.busy = false; throw e; }
      clearTimeout(this.retry);
      this.retry = setTimeout(() => this.flush(), 8000);
    }
    this.busy = false;
    if (this.again) { this.again = false; return this.flush({ throwOnError }); }
  },

  // ---------- Photos ----------
  /** Uploads a JPEG data URL and returns its storage path. Other values are returned unchanged. */
  async uploadImage(ref, clientId, name) {
    if (!ref || !/^data:image\/(jpeg|png|webp)/.test(ref)) return ref;
    const blob = await (await fetch(ref)).blob();
    const path = `${this.user.id}/${clientId}/${name}.jpg`;
    const { error } = await this.sb.storage.from(BUCKET).upload(path, blob, { contentType: blob.type, upsert: true });
    if (error) throw new Error('Photo upload failed: ' + error.message);
    this.urls.set(path, { url: ref, exp: Infinity }); // show the local copy straight away
    return path;
  },

  cachedUrl(path) {
    const c = this.urls.get(path);
    return c && c.exp > Date.now() ? c.url : null;
  },

  /** Fill in <img data-path> elements with short-lived signed URLs. */
  async resolveImages(root = document) {
    if (!this.user) return;
    const imgs = [...root.querySelectorAll('img[data-path]')].filter(i => !i.getAttribute('src'));
    if (!imgs.length) return;
    const need = [...new Set(imgs.map(i => i.dataset.path))].filter(p => !this.cachedUrl(p));
    if (need.length) {
      const { data, error } = await this.sb.storage.from(BUCKET).createSignedUrls(need, 60 * 60 * 24);
      if (error) return console.error(error);
      data.forEach(d => { if (d.signedUrl) this.urls.set(d.path, { url: d.signedUrl, exp: Date.now() + 23 * 3600e3 }); });
    }
    imgs.forEach(i => { const u = this.cachedUrl(i.dataset.path); if (u) i.src = u; });
  },
};

/** HTML attributes for an image that may be inline (data URL) or in storage (path). */
function imgAttr(ref) {
  if (!ref) return '';
  if (/^(data:|https?:|blob:)/.test(ref)) return `src="${ref}"`;
  const u = Cloud.cachedUrl(ref);
  return `data-path="${esc(ref)}"${u ? ` src="${u}"` : ''}`;
}

// ---------- Save status badge ----------
let badgeTimer;
function setSyncBadge(state) {
  const b = document.getElementById('syncBadge');
  if (!b) return;
  clearTimeout(badgeTimer);
  b.className = 'sync-badge show ' + state;
  b.textContent = { saving: 'Saving…', saved: 'Saved', error: 'Offline: will retry' }[state];
  if (state === 'saved') badgeTimer = setTimeout(() => b.classList.remove('show'), 1400);
}

window.addEventListener('online', () => Cloud.failed && Cloud.flush());
window.addEventListener('beforeunload', e => { if (Cloud.dirty()) { Cloud.flush(); e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'hidden') { if (Cloud.timer) Cloud.flush(); return; }
  // Back on the app: pick up changes made on another device
  if (Cloud.user && Date.now() - Cloud.lastLoad > 30000 && !document.getElementById('sheet').classList.contains('open')) {
    try { if (await Cloud.reload()) { refresh(); announceClientEntries(Cloud.fromClients); } } catch (e) { console.warn(e); }
  }
});

/** Tell the trainer what clients logged in their app since last time. */
function announceClientEntries(list) {
  if (!list?.length) return;
  const msg = list.length === 1 ? `📲 ${list[0].client.name.split(' ')[0]} ${entrySummary(list[0].entries)} in the app`
    : `📲 ${list.length} clients logged things in the app: ${list.map(x => x.client.name.split(' ')[0]).join(', ')}`;
  toast(msg);
}

// ---------------------------------------------------------------------------
// Sign-in screens
// ---------------------------------------------------------------------------
const Auth = {
  recovering: false,

  async boot() {
    if (!Cloud.configured()) return this.show('setup');
    const recoveryLink = /type=recovery/.test(location.hash);
    const linkError = new URLSearchParams(location.hash.replace(/^#/, '')).get('error_description');
    Cloud.init();
    this.show('loading', 'Loading…');
    Cloud.sb.auth.onAuthStateChange(event => {
      if (event === 'PASSWORD_RECOVERY') { this.recovering = true; this.show('recovery'); }
      if (event === 'SIGNED_OUT') { Cloud.reset(); this.show('signin'); }
    });
    const { data: { session } } = await Cloud.sb.auth.getSession();
    if (/access_token|error_description/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search + '#/home');
    if (recoveryLink || this.recovering) { this.recovering = true; return this.show(session ? 'recovery' : 'signin'); }
    if (session) return this.enter(session.user);
    this.show('signin', linkError ? linkError.replace(/\+/g, ' ') : '');
  },

  async enter(user) {
    this.show('loading', 'Loading your clients…');
    // Clients who sign in here are sent to their own app
    if (await Cloud.isClientUser()) { location.replace('client.html'); return; }
    try {
      const { imported, fromClients } = await Cloud.open(user, msg => this.show('loading', msg));
      document.body.classList.remove('signed-out');
      document.getElementById('auth').hidden = true;
      hydrateIcons(document);
      render();
      Cloud.listen(onMessageEvent);
      if (imported) toast(`Moved ${imported} client${imported === 1 ? '' : 's'} from this browser to your account`);
      else announceClientEntries(fromClients);
    } catch (e) {
      console.error(e);
      this.show('failed', e.message || String(e));
    }
  },

  async signOut() {
    try { await Cloud.flush({ throwOnError: true }); }
    catch { if (!confirm('Some changes have not been saved yet. Sign out anyway?')) return; }
    await Cloud.sb.auth.signOut();
  },

  show(mode, message = '') {
    document.body.classList.add('signed-out');
    closeSheet();
    const el = document.getElementById('auth');
    el.hidden = false;
    const brand = `<div class="auth-brand"><span class="brand-mark"></span><span>Track<b>3D</b></span></div>`;
    const err = message && mode !== 'confirm' ? `<div class="auth-error" role="alert">${esc(message)}</div>` : '';
    const screens = {
      loading: `<div class="auth-card center">${brand}<div class="spinner"></div><p class="muted">${esc(message)}</p></div>`,
      failed: `<div class="auth-card">${brand}<h1>Couldn't load your data</h1>
        <p class="muted">Check your internet connection and try again. If this keeps happening, make sure the database setup step in the README was completed.</p>
        <div class="auth-error">${esc(message)}</div>
        <button class="btn btn-primary btn-block" data-auth="retry">Try again</button>
        <button class="btn btn-ghost btn-block" data-auth="signout">Sign out</button></div>`,
      setup: `<div class="auth-card">${brand}<h1>Almost there</h1>
        <p class="muted">${window.supabase ? 'Connect the app to your Supabase project: add your Project URL and anon key to <code>js/config.js</code>, then reload this page. The README walks you through it.' : 'The sign-in library could not be loaded. Check your internet connection and reload the page.'}</p></div>`,
      signin: `<form class="auth-card" data-auth-form="signin">${brand}
        <h1>Welcome back</h1><p class="muted">Sign in to manage your clients.</p>${err}
        <div class="field"><label for="authEmail">Email</label><input id="authEmail" name="email" type="email" autocomplete="username" required></div>
        <div class="field"><label for="authPassword">Password</label><input id="authPassword" name="password" type="password" autocomplete="current-password" required></div>
        <button class="btn btn-primary btn-block" type="submit">Sign in</button>
        <button class="btn btn-ghost btn-block" type="button" data-auth="forgot">Forgot password?</button>
        <p class="auth-switch">New to Track3D? <button type="button" class="link-btn" data-auth="signup">Create a free account</button></p></form>`,
      signup: `<form class="auth-card" data-auth-form="signup">${brand}
        <h1>Create your account</h1><p class="muted">Run your PT business in one place: clients, workouts, plans, sessions and payments.</p>
        <div class="free-badge">${icon('check')}Free during early access. No card needed.</div>${err}
        <div class="field"><label for="authName">Your name</label><input id="authName" name="name" autocomplete="name" maxlength="60" required></div>
        <div class="field"><label for="authEmail">Email</label><input id="authEmail" name="email" type="email" autocomplete="username" required></div>
        <div class="field"><label for="authPassword">Password (at least 8 characters)</label><input id="authPassword" name="password" type="password" minlength="8" autocomplete="new-password" required></div>
        <button class="btn btn-primary btn-block" type="submit">Create account</button>
        <p class="auth-switch">Already have an account? <button type="button" class="link-btn" data-auth="signin">Sign in</button></p></form>`,
      confirm: `<div class="auth-card">${brand}<h1>Check your email</h1>
        <p class="muted">We've sent a link to <b>${esc(message)}</b>. Tap it to confirm your email and open your account. It can take a minute to arrive, so check your spam folder too.</p>
        <button class="btn btn-secondary btn-block" data-auth="signin">Back to sign in</button></div>`,
      forgot: `<form class="auth-card" data-auth-form="forgot">${brand}
        <h1>Reset password</h1><p class="muted">We'll email you a link to choose a new password.</p>${err}
        <div class="field"><label for="authEmail">Email</label><input id="authEmail" name="email" type="email" autocomplete="username" required></div>
        <button class="btn btn-primary btn-block" type="submit">Send reset link</button>
        <button class="btn btn-ghost btn-block" type="button" data-auth="signin">Back to sign in</button></form>`,
      sent: `<div class="auth-card">${brand}<h1>Check your email</h1>
        <p class="muted">If that address has an account, a reset link is on its way. Open it on this device.</p>
        <button class="btn btn-secondary btn-block" data-auth="signin">Back to sign in</button></div>`,
      recovery: `<form class="auth-card" data-auth-form="recovery">${brand}
        <h1>Choose a new password</h1>${err}
        <div class="field"><label for="authPassword">New password (at least 8 characters)</label><input id="authPassword" name="password" type="password" minlength="8" autocomplete="new-password" required></div>
        <button class="btn btn-primary btn-block" type="submit">Save password</button></form>`,
    };
    el.innerHTML = screens[mode];
    hydrateIcons(el);
    if (matchMedia('(min-width: 700px)').matches) el.querySelector('input')?.focus();
  },
};

document.addEventListener('click', e => {
  const b = e.target.closest('[data-auth]');
  if (!b) return;
  e.preventDefault();
  const a = b.dataset.auth;
  if (a === 'forgot' || a === 'signin' || a === 'signup') Auth.show(a);
  if (a === 'retry') Cloud.sb.auth.getSession().then(({ data }) => (data.session ? Auth.enter(data.session.user) : Auth.show('signin')));
  if (a === 'signout') Cloud.sb.auth.signOut();
});

document.addEventListener('submit', async e => {
  const form = e.target.closest('[data-auth-form]');
  if (!form) return;
  e.preventDefault();
  const d = Object.fromEntries(new FormData(form));
  const btn = form.querySelector('[type=submit]');
  btn.disabled = true; btn.classList.add('loading');
  const mode = form.dataset.authForm;
  try {
    if (mode === 'signin') {
      const { data, error } = await Cloud.sb.auth.signInWithPassword({ email: d.email.trim(), password: d.password });
      if (error) return Auth.show('signin', error.message === 'Invalid login credentials' ? 'Wrong email or password.' : error.message);
      return Auth.enter(data.user);
    }
    if (mode === 'signup') {
      const email = d.email.trim();
      const { data, error } = await Cloud.sb.auth.signUp({
        email, password: d.password,
        options: { data: { trainer_name: d.name.trim() }, emailRedirectTo: location.origin + location.pathname },
      });
      if (error) {
        const msg = /not allowed|disabled/i.test(error.message) ? 'New sign-ups are closed at the moment.'
          : /already registered|already exists/i.test(error.message) ? 'That email already has an account. Sign in instead.' : error.message;
        return Auth.show('signup', msg);
      }
      // An existing email comes back with no identities (Supabase hides whether it exists)
      if (data.user && Array.isArray(data.user.identities) && !data.user.identities.length) return Auth.show('signup', 'That email already has an account. Sign in instead.');
      if (data.session) { toast(`Welcome to Track3D, ${d.name.trim().split(' ')[0]}!`); return Auth.enter(data.user); }
      return Auth.show('confirm', email);
    }
    if (mode === 'forgot') {
      const { error } = await Cloud.sb.auth.resetPasswordForEmail(d.email.trim(), { redirectTo: location.origin + location.pathname });
      if (error) return Auth.show('forgot', error.message);
      return Auth.show('sent');
    }
    if (mode === 'recovery') {
      const { data, error } = await Cloud.sb.auth.updateUser({ password: d.password });
      if (error) return Auth.show('recovery', error.message);
      Auth.recovering = false;
      toast('Password updated');
      return Auth.enter(data.user);
    }
  } catch (err) {
    Auth.show(mode, err.message || 'Something went wrong. Check your connection.');
  } finally {
    btn.disabled = false; btn.classList.remove('loading');
  }
});
