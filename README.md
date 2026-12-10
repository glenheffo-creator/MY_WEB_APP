# Track3D

A mobile-friendly web app for personal trainers to manage clients, workouts, progress, photos, meal plans and weekly gym plans.

- **Your data lives in Supabase** (a hosted database) and you sign in with email and password, so your phone and computer show the same clients.
- **Only you can sign in.** Security rules in the database stop anyone else reading or changing your data, even with the app's public key.
- **No build step.** Plain HTML, CSS and JavaScript.

## One-time setup (about 10 minutes)

1. **Create a project.** Sign up at [supabase.com](https://supabase.com) and click **New project** (the free plan is fine). Save the database password somewhere safe.
2. **Create the database.** In your project, open **SQL Editor → New query**, paste the whole of [`supabase/schema.sql`](supabase/schema.sql) and click **Run**. You should see "Success. No rows returned".
3. **Create your login.** Go to **Authentication → Users → Add user → Create new user**. Enter your email and a password, and tick **Auto Confirm User**.
4. **Let trainers sign up.** Go to **Authentication → Sign In / Providers** and make sure **"Allow new users to sign up"** is **on**. This powers the *Create a free account* link on the sign-in screen. Each trainer only ever sees their own clients. To close sign-ups later, turn it off: the screen then says sign-ups are closed. With **Confirm email** on, new trainers get an email link before they can sign in. Supabase's built-in email only sends a few emails an hour, so add your own SMTP (Authentication → Emails → SMTP settings) before you advertise sign-ups.
5. **Allow password-reset links.** Go to **Authentication → URL Configuration** and set **Site URL** to the address you open the app at (for example your Codespaces link, or `http://localhost:3000`).
6. **Connect the app.** Go to **Project Settings → API** (or the **Connect** button). Copy the **Project URL** and the **anon public** / **publishable** key into [`js/config.js`](js/config.js):

   ```js
   window.APP_CONFIG = {
     supabaseUrl: 'https://abcdefghijklm.supabase.co',
     supabaseAnonKey: 'eyJhbGciOi... or sb_publishable_...',
   };
   ```

   This key is meant to be public, so it is fine to commit it. **Never** put the `service_role` / secret key in the app.

## Run it

You need [Node.js](https://nodejs.org) 18 or newer.

```bash
npm start
```

Then open **http://localhost:3000** and sign in. In GitHub Codespaces, open the **Ports** tab and click the globe icon next to port 3000. To use a different port, run `PORT=8080 npm start`.

**First sign-in:** if the browser you sign in on has data from the earlier browser-only version, it moves into your account automatically, photos included. Otherwise you start with five example clients. To clear those, use **Settings → Delete all data**.

## Hosting (Cloudflare)

The live app is at **https://my-web-app.glenheffo.workers.dev** (coach app) and **https://my-web-app.glenheffo.workers.dev/client.html** (client app). It's hosted on **Cloudflare** (as a Worker), connected to this GitHub repo. Every push to `main` goes live automatically within a minute or two. The free plan has plenty of room for this app.

**Set up (one time, about 15 minutes):**
1. Sign up at [dash.cloudflare.com](https://dash.cloudflare.com) (free).
2. Go to **Workers & Pages → Create** and import the **MY_WEB_APP** repo from GitHub. Cloudflare sets it up as a **Worker**, and the settings come from [`wrangler.jsonc`](wrangler.jsonc): it runs `npm run build`, serves the app, and runs the invite helper. The Worker's name must match `"name"` in that file (`my-web-app`).
3. In the Worker, go to **Settings → Variables and Secrets → Add**, choose type **Secret**, and add `SUPABASE_SERVICE_ROLE_KEY` (the Supabase **secret** key, from Project Settings → API Keys). `SUPABASE_URL` is already set in `wrangler.jsonc`.
4. Your address is shown on the Worker's page (`https://my-web-app.YOUR-NAME.workers.dev`). You can add your own domain under **Settings → Domains & Routes**.
5. In Supabase, go to **Authentication → URL Configuration**: set **Site URL** to that address, and add the address followed by `/**` to **Redirect URLs**. Save.

(It also works as a Cloudflare **Pages** project: build command `npm run build`, output directory `dist`, with both variables added in the project settings.)

Every push to `main` rebuilds automatically. A new secret takes effect straight away.

The invite helper lives in [`lib/invite-client.mjs`](lib/invite-client.mjs). The Worker runs it from [`worker/index.mjs`](worker/index.mjs) (Pages would use [`functions/api/invite-client.js`](functions/api/invite-client.js)), and security headers come from [`_headers`](_headers). The Netlify setup ([`netlify.toml`](netlify.toml)) still works if you ever go back.

## Client app

Each client can have their own Track3D app at **`/client.html`** on your site's address. It shows their plan, training week, meal plan, workouts, personal bests, goals, habits, check-ins, progress charts, upcoming sessions and **sessions left** on their package. It never shows your coach notes, prices, payments, photos or their contact details.

**Prescribed workouts:** on a client's **Gym plan** tab, tap **New workout** to build one exactly as you coach it:
- Tick **Superset with the one above** to group exercises. Two make a superset, three a tri-set, four or more a giant set (shown as A1/A2, B1/B2/B3…).
- For each exercise set sets, reps (e.g. `8-10`), weight, **tempo** (e.g. `3-1-1-0`), rest and coaching notes (typed or spoken).
- Choose what's recorded: **weight × reps**, **reps only**, **time** (holds, carries), **weight × time**, or **distance & time** (rows, runs).
- Pick the days it's done on (or one date). For semi-private groups, give it to other clients at the same time, or later with the copy button.

The client sees today's workout on their **Today** screen and all their workouts under **Plan**. **Start workout** records it set by set:
- Last time's numbers show for every exercise, with a target for today (e.g. *Try 62.5 kg*, *Beat 1:52*), and last time's weights are filled in.
- Tap ✓ to accept a set's target, add or remove sets, add an extra exercise, and add notes by typing or speaking.

You can record the same way in the coach app (**Start** on the workout), for example while running a semi-private session. Every set is saved, so workout history shows the detail (e.g. `100×8 · 100×6`, `1:05`, `500 m in 1:52`). Clients tap any exercise to see its history and a chart. The client's **Me** page shows their profile: goal, workouts, weeks in a row, PRs, body weight change and best lifts.

**Clients can log their own:** workouts (including by voice: *“squats 4 by 8 at 60 kilos”*, or repeat a recent workout), weekly check-ins, measurements, progress photos (sent privately to you; they can't see stored photos) and daily habit ticks. They can delete workouts they logged themselves. When you open the coach app, or come back to it, everything new is added to the client's record, marked **From app**, and a message tells you what came in (for example *“📲 Sarah logged a workout and checked in”*). Until then, the client already sees their own entries in their app.

**Chat:** you and each client who has the app can message each other. Open **Chat** in the menu (or **Message** on a client's profile). Messages arrive live, with unread counts on the menu and the Home screen, and **Seen** shows when your last message has been read. If you've turned on session alerts in Settings, a new message also pops up as a notification while the coach app is open in the background. Messages are only between you and that client. Nobody else can read them, and they can't be edited or deleted.

**To invite a client:** open their profile and tap **Invite to app**. Check their email, then tap **Create invite link** and send the link by WhatsApp, text, email or copy and paste. The link works once. Tapping it signs them in and asks them to choose a password. After that they sign in with their email and password. The chip on their profile changes from *Invite to app* to *Invited*, then *Using the app*. Tap it to send a new link (for example if they forget their password) or to remove their access.

**One-time setup for invites:**
1. In Supabase, open **SQL Editor** and run the latest [`supabase/schema.sql`](supabase/schema.sql) again. It is safe to re-run.
2. In Supabase, go to **Project Settings → API Keys** and copy the **secret** key (`service_role`). Keep it secret: it never goes in the app's code.
3. Add `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to the hosting settings and redeploy (see **Hosting** above).
4. In Supabase, go to **Authentication → URL Configuration** and add your site address followed by `/**` to **Redirect URLs**.
5. Optional: in **Authentication → Providers → Email**, set **Email OTP Expiration** to 86400 (24 hours) so links last a day.

Invites only work on the live site, not on `npm start`.

## Pages

| Page | What it does |
|---|---|
| Home | Welcome message, today's sessions (tick them off), weekly stats, this month's business summary, tomorrow's reminders still to send, personal bests set this week, quick "Add client" / "Log workout" buttons, recent workouts |
| Clients | Searchable list with photo, name, goal, next session and last workout. Shows each client's progress towards their main goal. Flags clients who owe money, are low on sessions, or are due a weekly check-in |
| Client profile | **Goals** at the top (weight, body fat, a measurement, a lift, or anything else): progress bars with 25/50/75% markers that update by themselves from measurements and logged lifts, and a 🎯 celebration when one is reached. Then tabs: **Workouts** (log exercises, sets, reps, weight, or load a template, or **say it**: tap 🎤 *Speak your sets* and say “bench press 3 sets of 10 at 60 kilos, then squats 4 by 8 at 100”. The exercises fill in and what you said is saved with the workout. Works in Chrome, Edge and Safari; elsewhere, use your keyboard's dictation key in the same box; history with PR badges; save any workout as a template; repeat a past workout; a celebration when a client sets a new personal best), **Check-ins** (weekly energy, sleep, mood, stress and nutrition ratings, wins, struggles and private coach notes, with a wellbeing score and trend chart), **Habits** (daily habits such as water, steps or sleep: tick off each day, with current and best streaks and a 30-day score), **Progress** (weight, body fat and measurements with charts; a personal-bests board for every exercise), **Photos** (upload, tap two to compare side by side), **Meal plan** (meals with calories and protein against daily targets), **Gym plan** (Mon–Sun programme), **Payments** (sell session packages, record payments, see sessions left and money owed) |
| Schedule | Book sessions and see them by day. 🔔 sends a client a ready-written reminder by text, WhatsApp or email. **Add to calendar** puts your upcoming sessions in your phone's calendar with an alert before each one |
| Business | Month by month: money received, packages sold, sessions done and active clients (each compared with last month), a 6-month chart of money received, and a **Needs attention** list (who owes you money, is low on sessions, is due a check-in or has gone quiet). The Home screen shows this month's summary. On a phone, open it from that summary card |
| Library | **Templates** (save a workout once, load it for any client in one tap; starter templates included) and an **exercise library** (75+ exercises by muscle group, add your own with coaching cues, see every client's best on each exercise). On a phone, open it from Settings or the + button |
| Chat | Conversations with clients who use the client app: unread counts, live messages and read receipts |
| Settings | Your name, kg/lb, currency (£/$/€), session alerts and the client reminder message, account and sign out, export/import a backup, reset or delete data |

## Good to know

- **Saving is automatic.** A small "Saving…" / "Saved" badge shows in the top corner. If you lose signal, it says "Offline: will retry" and saves once you're back online. Don't close the tab while it says that.
- **Using two devices:** when you switch back to the app, it picks up changes made on your other device (after 30 seconds away). If you edit on both devices at the same moment, the last save wins.
- **Photos** are shrunk, then stored privately in Supabase Storage. Only you can view them, through links that expire after a day. The free plan includes 1 GB of storage.
- **Backups:** Settings → Export saves your clients, workouts, plans and sessions to a file. Photos stay in your Supabase account.
- **Forgot your password?** Use "Forgot password?" on the sign-in screen (this needs step 5). You can also reset it from the Supabase dashboard under Authentication → Users.

## Files

```
index.html          App shell and bottom navigation
client.html         Client app (clients' own view)
css/styles.css      Dark theme, accent colour (--accent), animations, responsive layout
js/config.js        Your Supabase project URL and public key
js/cloud.js         Sign-in, loading/saving to Supabase, photo storage
js/store.js         Data model and example data
js/shared.js        Helpers shared by both apps (formatting, PRs, goals, habits…)
js/app.js           Pages, forms, routing and interactions
js/client.js        Client app pages and sign-in
lib/invite-client.mjs   Invite-link helper (runs on the host, holds the secret key)
worker/index.mjs    Cloudflare Worker: serves the app and the invite helper
wrangler.jsonc      Cloudflare Worker settings
functions/api/      Cloudflare Pages wrapper for the invite helper
netlify/functions/  Netlify wrapper for the invite helper (kept as a fallback)
_headers            Security headers (Cloudflare Pages)
js/voice.js         Voice logging: speech to text, and text to sets/reps/weight
js/chart.js         Progress line chart
js/icons.js         Icon set
server.js           Tiny static file server (npm start)
supabase/schema.sql Database tables, security rules and photo bucket
```

To change the accent colour, edit `--accent` at the top of `css/styles.css`.
