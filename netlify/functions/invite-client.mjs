// Netlify wrapper for the invite helper (see lib/invite-client.mjs).
import { handleInvite } from '../../lib/invite-client.mjs';

export default req => handleInvite(req, process.env);
export const config = { path: '/api/invite-client' };
