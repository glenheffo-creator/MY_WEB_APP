// ---------------------------------------------------------------------------
// Track3D: create a sign-in link for a client. Shared by the Cloudflare Pages
// function (functions/api/invite-client.js) and the Netlify function
// (netlify/functions/invite-client.mjs); both serve it at /api/invite-client.
//
// The trainer app calls this with the trainer's sign-in token. It checks the
// trainer owns the client, creates (or finds) the client's account, links it to
// the client, and returns a one-time link for the trainer to send.
// It needs two environment variables in the hosting settings (never in the app's code):
//   SUPABASE_URL               e.g. https://abcdefghijklm.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY  the secret / service_role key
// ---------------------------------------------------------------------------
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function handleInvite(req, env = {}) {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const url = (env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) return json({ error: 'Client invites are not set up yet. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to the hosting settings (see the README).' }, 500);

  if (key.startsWith('sb_publishable_')) return json({ error: 'The key in the hosting settings is the publishable key. Use the Supabase secret key (starts with sb_secret_) instead.' }, 500);

  // Secret keys: the new sb_secret_ keys go in the apikey header only; legacy keys are also a bearer token.
  const admin = { apikey: key, 'content-type': 'application/json', ...(key.startsWith('eyJ') ? { authorization: `Bearer ${key}` } : {}) };
  const call = async (path, init = {}) => {
    const r = await fetch(url + path, { ...init, headers: { ...admin, ...(init.headers || {}) } });
    const text = await r.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { ok: r.ok, status: r.status, data };
  };

  // 1. Who is asking?
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'Please sign in again.' }, 401);
  const me = await call('/auth/v1/user', { headers: { authorization: `Bearer ${token}` } });
  if (!me.ok || !me.data?.id) return json({ error: 'Please sign in again.' }, 401);
  const trainerId = me.data.id;

  let body;
  try { body = await req.json(); } catch { return json({ error: 'Bad request' }, 400); }
  const clientId = String(body.clientId || '');
  const email = String(body.email || '').trim().toLowerCase();
  if (!clientId || !EMAIL.test(email)) return json({ error: 'Enter a valid email address.' }, 400);
  if (email === String(me.data.email || '').toLowerCase()) return json({ error: 'That is your own email. Use the client’s email address.' }, 400);

  // 2. The caller must be a trainer who owns this client
  const q = s => encodeURIComponent(s);
  const own = await call(`/rest/v1/clients?select=id&owner=eq.${q(trainerId)}&id=eq.${q(clientId)}`);
  if (own.status === 401 || own.status === 403) return json({ error: `The key in the hosting settings was refused (${own.status}: ${own.data?.message || 'no details'}). Use the Supabase secret key (starts with sb_secret_).` }, 500);
  if (!own.ok) return json({ error: `Could not check the client (Supabase said ${own.status}: ${own.data?.message || own.data?.msg || own.data?.error || 'no details'}).` }, 500);
  if (!own.data?.length) return json({ error: 'Client not found.' }, 404);
  const meClient = await call(`/rest/v1/client_accounts?select=user_id&user_id=eq.${q(trainerId)}`);
  if (meClient.data?.length) return json({ error: 'Only trainers can invite clients.' }, 403);

  // 3. Create the account with an invite link, or a sign-in link if it already exists
  const redirectTo = `${new URL(req.url).origin}/client.html`;
  let link = await call('/auth/v1/admin/generate_link', { method: 'POST', body: JSON.stringify({ type: 'invite', email, redirect_to: redirectTo }) });
  let existing = false;
  if (!link.ok && [400, 409, 422].includes(link.status)) {
    existing = true;
    link = await call('/auth/v1/admin/generate_link', { method: 'POST', body: JSON.stringify({ type: 'magiclink', email, redirect_to: redirectTo }) });
  }
  const userId = link.data?.id || link.data?.user?.id;
  const actionLink = link.data?.action_link || link.data?.properties?.action_link;
  if (!link.ok || !userId || !actionLink) return json({ error: `Could not create the link (${link.data?.msg || link.data?.message || link.status}).` }, 502);

  // 4. Don't let one person become two people's client, or a trainer become a client
  if (existing) {
    const other = await call(`/rest/v1/client_accounts?select=owner,client_id&user_id=eq.${q(userId)}`);
    const linked = other.data?.[0];
    if (linked && (linked.owner !== trainerId || linked.client_id !== clientId)) return json({ error: 'That email is already linked to another client.' }, 409);
    const trainerRows = await call(`/rest/v1/clients?select=id&owner=eq.${q(userId)}&limit=1`);
    if (trainerRows.data?.length) return json({ error: 'That email belongs to a trainer account.' }, 409);
  }

  // 5. Link the account to this client (replacing any earlier email for the same client)
  await call(`/rest/v1/client_accounts?owner=eq.${q(trainerId)}&client_id=eq.${q(clientId)}&user_id=neq.${q(userId)}`, { method: 'DELETE' });
  const save = await call('/rest/v1/client_accounts?on_conflict=user_id', {
    method: 'POST',
    headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ user_id: userId, owner: trainerId, client_id: clientId, email, invited_at: new Date().toISOString() }),
  });
  if (!save.ok) return json({ error: `Could not link the account (${save.data?.message || save.status}).` }, 500);

  return json({ link: actionLink, existing });
}
