# PT Client Manager

A mobile-friendly web app for personal trainers to manage clients, workouts, progress, photos, meal plans and weekly gym plans.

- **No database and no logins.** Everything is saved in your browser (localStorage) on the device you use.
- **No installs.** Plain HTML, CSS and JavaScript with no dependencies.
- Five example clients are loaded the first time you open it. To clear them, go to **Settings → Delete all data**. To bring them back, use **Settings → Reset to example data**.

## Run it

You need [Node.js](https://nodejs.org) 18 or newer.

```bash
npm start
```

Then open **http://localhost:3000**. To use a different port, run `PORT=8080 npm start`.

In GitHub Codespaces, open the **Ports** tab and click the globe icon next to port 3000.

**On your phone:** when your phone is on the same Wi-Fi as your computer, open `http://<your-computer's-IP>:3000`. You can also use "Add to Home Screen" so it opens like an app.

## Pages

| Page | What it does |
|---|---|
| Home | Welcome message, today's sessions (tick them off), weekly stats, quick "Add client" / "Log workout" buttons, recent workouts |
| Clients | Searchable list with photo, name, goal, next session and last workout |
| Client profile | Tabs: **Workouts** (log exercises, sets, reps, weight; history; repeat a past workout), **Progress** (weight, body fat and measurements with charts), **Photos** (upload, tap two to compare side by side), **Meal plan** (meals with calories and protein against daily targets), **Gym plan** (Mon–Sun programme) |
| Schedule | Book sessions and see them by day |
| Settings | Your name, kg/lb, export/import a backup, reset or delete data |

## Good to know

- Browser storage holds about 5 MB. Photos are shrunk before they are saved, but if you store many of them you will see a "storage is full" message. If that happens, delete old photos or export a backup.
- Data does **not** sync between devices or browsers. Use **Export / Import** in Settings to move it.
- Clearing your browser's site data deletes the app's data too, so export a backup now and then.

## Files

```
index.html          App shell and bottom navigation
css/styles.css      Dark theme, accent colour (--accent), animations, responsive layout
js/store.js         Data model, example data, saving to the browser
js/app.js           Pages, forms, routing and interactions
js/chart.js         Progress line chart
js/icons.js         Icon set
server.js           Tiny static file server (npm start)
```

To change the accent colour, edit `--accent` at the top of `css/styles.css`.
