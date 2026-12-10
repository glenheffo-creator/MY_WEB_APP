// ---------------------------------------------------------------------------
// Cloudflare Worker: serves the app's files (from dist/) and the invite helper.
// Settings live in wrangler.jsonc. The secret key is a Worker secret
// (SUPABASE_SERVICE_ROLE_KEY), never in the code.
// ---------------------------------------------------------------------------
import { handleInvite } from '../lib/invite-client.mjs';

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/invite-client') return handleInvite(request, env);
    return env.ASSETS.fetch(request);
  },
};
