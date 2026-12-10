// Cloudflare Pages wrapper for the invite helper (see lib/invite-client.mjs).
// Served at /api/invite-client. Secrets come from the project's environment variables.
import { handleInvite } from '../../lib/invite-client.mjs';

export const onRequest = ({ request, env }) => handleInvite(request, env);
