// ---------------------------------------------------------------------------
// Data layer. Changes are saved to Supabase by cloud.js.
// ---------------------------------------------------------------------------
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);

function isoDate(d = new Date()) {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
}
function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return isoDate(d);
}
const today = () => isoDate();

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAY_NAMES = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
const MEASUREMENTS = [
  { key: 'weight', label: 'Weight', unitKey: 'weight' },
  { key: 'bodyFat', label: 'Body fat', unit: '%' },
  { key: 'waist', label: 'Waist', unit: 'cm' },
  { key: 'chest', label: 'Chest', unit: 'cm' },
  { key: 'hips', label: 'Hips', unit: 'cm' },
  { key: 'arms', label: 'Arms', unit: 'cm' },
  { key: 'thighs', label: 'Thighs', unit: 'cm' },
];

// --- Exercise library & starter templates ----------------------------------
const EX_CATEGORIES = ['Legs', 'Chest', 'Back', 'Shoulders', 'Arms', 'Core', 'Full body', 'Cardio'];
const EXERCISE_LIBRARY = [
  ['Back squat', 'Legs'], ['Front squat', 'Legs'], ['Goblet squat', 'Legs'], ['Romanian deadlift', 'Legs'], ['Hip thrust', 'Legs'],
  ['Glute bridge', 'Legs'], ['Leg press', 'Legs'], ['Walking lunges', 'Legs'], ['Reverse lunges', 'Legs'], ['Bulgarian split squat', 'Legs'],
  ['Step-ups', 'Legs'], ['Leg curl', 'Legs'], ['Leg extension', 'Legs'], ['Calf raises', 'Legs'], ['Box jumps', 'Legs'],
  ['Bench press', 'Chest'], ['Incline bench press', 'Chest'], ['Incline dumbbell press', 'Chest'], ['Dumbbell bench press', 'Chest'],
  ['Push-ups', 'Chest'], ['Chest fly', 'Chest'], ['Cable crossover', 'Chest'], ['Chest dips', 'Chest'],
  ['Deadlift', 'Back'], ['Pull-ups', 'Back'], ['Chin-ups', 'Back'], ['Lat pulldown', 'Back'], ['Barbell row', 'Back'], ['Bent-over row', 'Back'],
  ['Dumbbell row', 'Back'], ['Seated row', 'Back'], ['T-bar row', 'Back'], ['Face pulls', 'Back'], ['Back extension', 'Back'],
  ['Overhead press', 'Shoulders'], ['Seated dumbbell press', 'Shoulders'], ['Arnold press', 'Shoulders'], ['Lateral raises', 'Shoulders'],
  ['Front raises', 'Shoulders'], ['Rear delt fly', 'Shoulders'], ['Upright row', 'Shoulders'], ['Shrugs', 'Shoulders'],
  ['Bicep curls', 'Arms'], ['Hammer curls', 'Arms'], ['Preacher curls', 'Arms'], ['Tricep pushdown', 'Arms'], ['Tricep dips', 'Arms'],
  ['Skull crushers', 'Arms'], ['Overhead tricep extension', 'Arms'], ['Close-grip bench press', 'Arms'],
  ['Plank (secs)', 'Core'], ['Side plank (secs)', 'Core'], ['Dead bug', 'Core'], ['Bird dog', 'Core'], ['Pallof press', 'Core'],
  ['Hanging leg raises', 'Core'], ['Cable crunch', 'Core'], ['Russian twists', 'Core'], ['Ab wheel rollout', 'Core'],
  ['Kettlebell swings', 'Full body'], ['Farmer carry', 'Full body'], ['Clean and press', 'Full body'], ['Thrusters', 'Full body'],
  ['Burpees', 'Full body'], ['Turkish get-up', 'Full body'], ['Sled push', 'Full body'], ['Wall balls', 'Full body'],
  ['Rowing machine (mins)', 'Cardio'], ['Bike intervals (mins)', 'Cardio'], ['Treadmill run (mins)', 'Cardio'], ['Incline walk (mins)', 'Cardio'],
  ['Ski erg (mins)', 'Cardio'], ['Skipping (mins)', 'Cardio'], ['Battle ropes (secs)', 'Cardio'],
].map(([name, category]) => ({ name, category }));

const STARTER_TEMPLATES = [
  ['Push', [['Bench press', 4, 8, 60], ['Incline dumbbell press', 3, 10, 22], ['Overhead press', 3, 8, 35], ['Lateral raises', 3, 15, 8], ['Tricep pushdown', 3, 12, 25]]],
  ['Pull', [['Deadlift', 4, 5, 100], ['Pull-ups', 4, 8, 0], ['Barbell row', 3, 10, 50], ['Face pulls', 3, 15, 15], ['Bicep curls', 3, 12, 10]]],
  ['Legs', [['Back squat', 4, 8, 70], ['Romanian deadlift', 3, 10, 60], ['Leg press', 3, 12, 120], ['Walking lunges', 3, 12, 12], ['Calf raises', 4, 15, 40]]],
  ['Full body', [['Goblet squat', 3, 12, 20], ['Push-ups', 3, 12, 0], ['Dumbbell row', 3, 12, 20], ['Kettlebell swings', 4, 15, 16], ['Plank (secs)', 3, 45, 0]]],
  ['Core & conditioning', [['Dead bug', 3, 12, 0], ['Pallof press', 3, 12, 10], ['Hanging leg raises', 3, 10, 0], ['Farmer carry', 3, 40, 24], ['Bike intervals (mins)', 1, 15, 0]]],
];
const starterTemplates = () => STARTER_TEMPLATES.map(([name, exs]) => ({
  id: uid(), name, notes: '', exercises: exs.map(([n, sets, reps, weight]) => ({ name: n, sets, reps, weight })),
}));

// --- Example data ----------------------------------------------------------

function placeholderPhoto(label, girth, hue) {
  // A simple stylised silhouette so the photo comparison has something to show.
  const w = Math.round(girth);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${hue},30%,22%)"/><stop offset="1" stop-color="hsl(${hue},25%,9%)"/></linearGradient></defs>
  <rect width="300" height="400" fill="url(#g)"/>
  <g fill="hsl(${hue},25%,62%)" opacity=".9">
    <circle cx="150" cy="80" r="34"/>
    <rect x="${150 - w / 2}" y="124" width="${w}" height="150" rx="${w / 3}"/>
    <rect x="${150 - w / 2 - 24}" y="132" width="20" height="120" rx="10"/>
    <rect x="${150 + w / 2 + 4}" y="132" width="20" height="120" rx="10"/>
    <rect x="${150 - w / 2 + 6}" y="262" width="${w / 2 - 10}" height="130" rx="14"/>
    <rect x="${154}" y="262" width="${w / 2 - 10}" height="130" rx="14"/>
  </g>
  <text x="16" y="384" font-family="system-ui,sans-serif" font-size="18" font-weight="700" fill="rgba(255,255,255,.75)">${label}</text>
</svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

function seedData() {
  const t = today();
  const wobble = (i, k) => Math.sin(i * 1.7 + k) * 0.35;

  const makeProgress = (start, end, base, weeks = 10) => {
    const out = [];
    for (let i = 0; i <= weeks; i++) {
      const f = i / weeks;
      const lerp = (a, b) => +(a + (b - a) * f + wobble(i, a)).toFixed(1);
      out.push({
        id: uid(),
        date: addDays(t, -(weeks - i) * 7),
        weight: lerp(start.weight, end.weight),
        bodyFat: lerp(start.bodyFat, end.bodyFat),
        waist: lerp(start.waist, end.waist),
        chest: lerp(base.chest, base.chest + (end.weight - start.weight) * 0.6),
        hips: lerp(base.hips, base.hips + (end.weight - start.weight) * 0.5),
        arms: lerp(base.arms, base.arms + (end.weight - start.weight) * 0.15),
        thighs: lerp(base.thighs, base.thighs + (end.weight - start.weight) * 0.3),
      });
    }
    return out;
  };

  const W = {
    legs: ['Legs', [['Back squat', 4, 8, 60], ['Romanian deadlift', 3, 10, 50], ['Walking lunges', 3, 12, 14], ['Leg press', 3, 12, 120], ['Calf raises', 4, 15, 40]]],
    upper: ['Upper body', [['Bench press', 4, 8, 50], ['Bent-over row', 4, 10, 45], ['Overhead press', 3, 8, 30], ['Lat pulldown', 3, 12, 45], ['Bicep curls', 3, 12, 10]]],
    push: ['Push', [['Bench press', 5, 5, 85], ['Incline dumbbell press', 4, 8, 30], ['Overhead press', 4, 6, 55], ['Tricep dips', 3, 10, 0], ['Lateral raises', 3, 15, 10]]],
    pull: ['Pull', [['Deadlift', 5, 3, 140], ['Pull-ups', 4, 8, 0], ['Barbell row', 4, 8, 70], ['Face pulls', 3, 15, 20], ['Hammer curls', 3, 10, 16]]],
    full: ['Full body', [['Goblet squat', 3, 12, 16], ['Push-ups', 3, 12, 0], ['Kettlebell swings', 4, 15, 16], ['Seated row', 3, 12, 35], ['Plank (secs)', 3, 45, 0]]],
    core: ['Core & conditioning', [['Dead bug', 3, 12, 0], ['Glute bridge', 3, 15, 20], ['Bird dog', 3, 10, 0], ['Pallof press', 3, 12, 10], ['Bike intervals (mins)', 1, 15, 0]]],
  };
  const workout = (tpl, date, scale = 1) => ({
    id: uid(),
    date,
    name: W[tpl][0],
    notes: '',
    exercises: W[tpl][1].map(([name, sets, reps, weight]) => ({ name, sets, reps, weight: Math.round(weight * scale / 2.5) * 2.5 })),
  });
  const history = (pattern, scaleFrom) => {
    const out = [];
    let i = 0;
    for (let back = 27; back >= 0; back--) {
      const d = new Date(addDays(t, -back) + 'T12:00:00');
      const dow = (d.getDay() + 6) % 7; // Monday = 0
      if (pattern[dow]) {
        const progress = scaleFrom + (1 - scaleFrom) * ((27 - back) / 27);
        out.push(workout(pattern[dow], isoDate(d), progress));
        i++;
      }
    }
    return out.reverse();
  };

  const meals = {
    cut: [
      ['07:30', 'Breakfast', 'Greek yoghurt, berries, 30 g oats, honey', 380, 28],
      ['10:30', 'Snack', 'Apple + 20 g almonds', 210, 6],
      ['13:00', 'Lunch', 'Grilled chicken salad, quinoa, olive oil dressing', 520, 42],
      ['16:00', 'Pre-workout', 'Protein shake + banana', 260, 26],
      ['19:30', 'Dinner', 'Salmon, sweet potato, green beans', 560, 38],
    ],
    bulk: [
      ['07:00', 'Breakfast', '4 eggs, 2 slices sourdough, avocado', 720, 34],
      ['10:00', 'Snack', 'Protein oats with peanut butter', 610, 40],
      ['13:00', 'Lunch', 'Beef mince, rice, peppers, cheese', 850, 52],
      ['16:30', 'Pre-workout', 'Bagel with jam + whey shake', 480, 32],
      ['19:30', 'Dinner', 'Chicken thighs, pasta, pesto, broccoli', 820, 55],
      ['22:00', 'Before bed', 'Cottage cheese + honey', 260, 24],
    ],
    balanced: [
      ['07:30', 'Breakfast', 'Overnight oats, chia, banana, whey', 450, 32],
      ['12:30', 'Lunch', 'Turkey wrap, hummus, side salad', 540, 38],
      ['15:30', 'Snack', 'Skyr + granola', 240, 20],
      ['19:00', 'Dinner', 'Lean steak, potatoes, roasted veg', 640, 46],
    ],
  };
  const mealPlan = key => meals[key].map(([time, name, foods, calories, protein]) => ({ id: uid(), time, name, foods, calories, protein }));

  const plan = obj => Object.fromEntries(DAYS.map(d => [d, obj[d] || { focus: 'Rest', notes: 'Recovery: walk 8–10k steps, mobility 15 mins.' }]));

  const photos = (hue, startGirth, endGirth) => [
    { id: uid(), date: addDays(t, -70), src: placeholderPhoto('Week 0 (example)', startGirth, hue), note: 'Starting point' },
    { id: uid(), date: addDays(t, -35), src: placeholderPhoto('Week 5 (example)', (startGirth + endGirth) / 2, hue), note: 'Halfway check-in' },
    { id: uid(), date: addDays(t, -2), src: placeholderPhoto('Week 10 (example)', endGirth, hue), note: 'Latest' },
  ];

  const clients = [
    {
      id: uid(), name: 'Sarah Mitchell', goal: 'Lose 8 kg before her wedding', photo: null, hue: 330,
      phone: '07700 900123', email: 'sarah@example.com', startDate: addDays(t, -70), notes: 'Old knee niggle: avoid deep lunges.',
      calorieTarget: 1900, proteinTarget: 140,
      workouts: history([ 'legs', null, 'upper', null, 'full', null, null ], 0.8),
      progress: makeProgress({ weight: 74.2, bodyFat: 31, waist: 84 }, { weight: 68.6, bodyFat: 27, waist: 77 }, { chest: 96, hips: 104, arms: 30, thighs: 60 }),
      photos: photos(330, 120, 98),
      mealPlan: mealPlan('cut'),
      gymPlan: plan({
        mon: { focus: 'Legs', notes: 'Squat 4×8, RDL 3×10, leg press 3×12, calves 4×15' },
        tue: { focus: 'Cardio', notes: '30 mins incline walk, zone 2' },
        wed: { focus: 'Upper body', notes: 'Bench 4×8, row 4×10, OHP 3×8, pulldown 3×12' },
        fri: { focus: 'Full body', notes: 'Goblet squat, push-ups, KB swings, seated row' },
        sat: { focus: 'Cardio', notes: '5 km jog or HIIT class' },
      }),
    },
    {
      id: uid(), name: 'James Carter', goal: 'Build muscle: bulk to 82 kg', photo: null, hue: 210,
      phone: '07700 900456', email: 'james@example.com', startDate: addDays(t, -70), notes: 'Works night shifts on alternate weeks.',
      calorieTarget: 3400, proteinTarget: 180,
      workouts: history([ 'push', 'pull', null, 'legs', 'upper', null, null ], 0.85),
      progress: makeProgress({ weight: 75.8, bodyFat: 14, waist: 79 }, { weight: 79.4, bodyFat: 14.5, waist: 80 }, { chest: 98, hips: 94, arms: 34, thighs: 56 }),
      photos: photos(210, 92, 110),
      mealPlan: mealPlan('bulk'),
      gymPlan: plan({
        mon: { focus: 'Push', notes: 'Bench 5×5, incline DB 4×8, OHP 4×6, dips, laterals' },
        tue: { focus: 'Pull', notes: 'Deadlift 5×3, pull-ups 4×8, row 4×8, face pulls' },
        thu: { focus: 'Legs', notes: 'Squat 5×5, RDL, leg press, calves' },
        fri: { focus: 'Upper body', notes: 'Hypertrophy: 4×10–12 all movements' },
      }),
    },
    {
      id: uid(), name: 'Priya Sharma', goal: 'Run a half marathon & tone up', photo: null, hue: 160,
      phone: '07700 900789', email: 'priya@example.com', startDate: addDays(t, -70), notes: 'Race date: April. Long runs on Sundays.',
      calorieTarget: 2200, proteinTarget: 120,
      workouts: history([ null, 'full', null, 'core', null, 'legs', null ], 0.9),
      progress: makeProgress({ weight: 63.5, bodyFat: 26, waist: 74 }, { weight: 61.8, bodyFat: 23.5, waist: 70 }, { chest: 88, hips: 98, arms: 27, thighs: 55 }),
      photos: photos(160, 104, 94),
      mealPlan: mealPlan('balanced'),
      gymPlan: plan({
        mon: { focus: 'Cardio', notes: 'Easy run 5 km' },
        tue: { focus: 'Full body', notes: 'Strength circuit, 3 rounds' },
        wed: { focus: 'Cardio', notes: 'Intervals: 6 × 800 m' },
        thu: { focus: 'Core', notes: 'Core & conditioning + mobility' },
        sat: { focus: 'Legs', notes: 'Single-leg strength, plyometrics' },
        sun: { focus: 'Long run', notes: '12–16 km easy pace' },
      }),
    },
    {
      id: uid(), name: 'Marcus Lee', goal: 'Strength: 180 kg deadlift', photo: null, hue: 35,
      phone: '07700 900321', email: 'marcus@example.com', startDate: addDays(t, -70), notes: 'Competing in a novice powerlifting meet.',
      calorieTarget: 3000, proteinTarget: 190,
      workouts: history([ 'pull', null, 'push', null, 'legs', null, null ], 0.9),
      progress: makeProgress({ weight: 88.0, bodyFat: 18, waist: 88 }, { weight: 88.9, bodyFat: 17, waist: 87 }, { chest: 108, hips: 102, arms: 38, thighs: 64 }),
      photos: photos(35, 118, 116),
      mealPlan: mealPlan('bulk'),
      gymPlan: plan({
        mon: { focus: 'Deadlift', notes: 'Deadlift top set + back-offs, accessories' },
        wed: { focus: 'Bench', notes: 'Bench 5×5, close-grip, rows' },
        fri: { focus: 'Squat', notes: 'Squat 5×5, pause squats, core' },
        sat: { focus: 'Conditioning', notes: 'Sled pushes, carries' },
      }),
    },
    {
      id: uid(), name: 'Emma Wilson', goal: 'Post-pregnancy core & fitness', photo: null, hue: 270,
      phone: '07700 900654', email: 'emma@example.com', startDate: addDays(t, -35), notes: 'Cleared by GP. Focus on pelvic floor & core.',
      calorieTarget: 2100, proteinTarget: 115,
      workouts: history([ null, 'core', null, 'full', null, null, null ], 0.9).slice(0, 5),
      progress: makeProgress({ weight: 70.5, bodyFat: 32, waist: 86 }, { weight: 68.9, bodyFat: 30, waist: 82 }, { chest: 94, hips: 102, arms: 29, thighs: 58 }, 5),
      photos: [],
      mealPlan: mealPlan('balanced'),
      gymPlan: plan({
        tue: { focus: 'Core', notes: 'Breathing, dead bugs, bird dogs, glute bridges' },
        thu: { focus: 'Full body', notes: 'Light circuit, 2–3 rounds' },
        sat: { focus: 'Walk', notes: 'Buggy walk 45 mins' },
      }),
    },
  ];

  // Example session packages and payments
  const pack = (name, sessions, price, dayOffset) => ({ id: uid(), name, sessions, price, date: addDays(t, dayOffset) });
  const pay = (amount, dayOffset, method = 'Card', note = '') => ({ id: uid(), amount, date: addDays(t, dayOffset), method, note });
  Object.assign(clients[0], { packages: [pack('10 sessions', 10, 400, -21)], payments: [pay(400, -21)] });
  Object.assign(clients[1], { packages: [pack('10 sessions', 10, 400, -30)], payments: [pay(200, -30, 'Bank transfer', 'First half'), pay(100, -3, 'Bank transfer', 'Second instalment')] });
  Object.assign(clients[2], { packages: [pack('5 sessions', 5, 225, -6)], payments: [pay(225, -6, 'Cash')] });
  Object.assign(clients[3], { packages: [pack('20 sessions', 20, 720, -60)], payments: [pay(720, -60, 'Bank transfer')] });
  // Example weekly check-ins (Emma has none yet, so hers shows as due)
  const WINS = ['Hit protein target 6 of 7 days', 'New PR in the gym', 'Walked 10k steps every day', 'Slept better this week', 'Meal prepped on Sunday', 'Felt strong in every session'];
  const STRUGGLES = ['Busy week at work', 'Weekend eating was off plan', 'Sore knees after leg day', 'Only slept 6 hours a few nights', '', 'Missed one session'];
  const weekly = (k, weeks, lastBack) => Array.from({ length: weeks }, (_, i) => {
    const r = n => Math.max(1, Math.min(5, Math.round(3.4 + i * 0.12 + Math.sin(i * 2.1 + k + n) * 1.1)));
    return { id: uid(), date: addDays(t, -lastBack - (weeks - 1 - i) * 7), energy: r(1), sleep: r(2), mood: r(3), stress: 6 - r(4), nutrition: r(5),
      wins: WINS[(i + k) % WINS.length], struggles: STRUGGLES[(i * 2 + k) % STRUGGLES.length], coachNotes: '' };
  });
  // Prescribed workouts (supersets, tempo, timed work)
  const px = (name, extra = {}) => ({ id: uid(), name, ...extra });
  const lowerA = () => ({ id: uid(), name: 'Lower body A', days: ['mon', 'thu'], date: '', notes: 'Warm up 10 min on the bike. Rest strictly.', exercises: [
    px('Back squat', { sets: 4, reps: '6-8', weight: '', tempo: '3-1-1-0', rest: '120s', notes: 'Brace hard, knees out' }),
    px('Romanian deadlift', { sets: 3, reps: '8-10', tempo: '3-0-1-1', rest: '60s', joined: false }),
    px('Walking lunges', { sets: 3, reps: '12', joined: true }),
    px('Plank', { sets: 3, track: 't', time: '0:45', joined: true }),
    px('Row (erg)', { sets: 1, track: 'dt', distance: 500, notes: 'All out' }),
  ] });
  const upperA = () => ({ id: uid(), name: 'Upper body A', days: ['tue', 'fri'], date: '', notes: '', exercises: [
    px('Bench press', { sets: 4, reps: '8', tempo: '2-1-1-0', rest: '90s' }),
    px('Bent-over row', { sets: 4, reps: '10', joined: true }),
    px('Overhead press', { sets: 3, reps: '8-10' }),
    px('Lat pulldown', { sets: 3, reps: '12', joined: true }),
    px('Push-ups', { sets: 3, reps: 'AMRAP', track: 'r', joined: true }),
  ] });
  clients.forEach(c => { c.prescribed = [lowerA(), upperA()]; });
  clients[0].checkins = weekly(0, 6, 2);
  clients[1].checkins = weekly(1, 6, 5);
  clients[2].checkins = weekly(2, 5, 1);
  clients[3].checkins = weekly(3, 4, 10);
  // Example habits: a daily tick list with some missed days
  const habit = (name, target, k, rate, days = 40) => ({
    id: uid(), name, target,
    done: Array.from({ length: days }, (_, i) => i).filter(i => i === 0 ? false : (Math.sin(i * 1.3 + k) + 1) / 2 < rate || i < 4 + (k % 5)).map(i => addDays(t, -i)),
  });
  clients[0].habits = [habit('Drink 2 L water', '2 litres', 1, 0.8), habit('10k steps', '10,000 steps', 2, 0.6), habit('No snacking after 8 pm', '', 3, 0.7)];
  clients[1].habits = [habit('Hit protein target', '180 g', 4, 0.85), habit('8 hours sleep', '8 h', 5, 0.5)];
  clients[2].habits = [habit('Stretch 10 minutes', '10 min', 6, 0.65), habit('Drink 2 L water', '2 litres', 7, 0.75)];
  clients[4].habits = [habit('Pelvic floor exercises', '3 × 10', 8, 0.7), habit('Walk 30 minutes', '30 min', 9, 0.6)];
  // Example goals (progress comes from measurements and logged lifts)
  const goal = g => ({ id: uid(), title: '', deadline: null, achievedAt: null, ...g });
  clients[0].goals = [goal({ type: 'weight', start: 74.2, target: 66.2, deadline: addDays(t, 60) }), goal({ type: 'measure', metric: 'waist', start: 84, target: 75 })];
  clients[1].goals = [goal({ type: 'weight', start: 75.8, target: 82, deadline: addDays(t, 90) }), goal({ type: 'lift', exercise: 'Bench press', start: 70, target: 100 })];
  clients[2].goals = [goal({ type: 'custom', title: 'Long run distance', unit: 'km', start: 5, target: 21.1, current: 16, deadline: addDays(t, 120) }),
    goal({ type: 'custom', title: 'Run 10 km without stopping', unit: 'km', start: 0, target: 10, current: 10, achievedAt: addDays(t, -20) })];
  clients[3].goals = [goal({ type: 'lift', exercise: 'Deadlift', start: 120, target: 180, deadline: addDays(t, 75) }), goal({ type: 'bodyFat', start: 18, target: 15 })];
  clients[4].goals = [goal({ type: 'measure', metric: 'waist', start: 86, target: 78 })];
  clients.forEach(x => { x.packages ||= []; x.payments ||= []; x.checkins ||= []; x.habits ||= []; x.goals ||= []; });

  const c = clients.map(x => x.id);
  const session = (clientId, dayOffset, time, type, done = false) => ({ id: uid(), clientId, date: addDays(t, dayOffset), time, duration: 60, type, done });
  const sessions = [
    session(c[0], 0, '07:00', 'Legs'),
    session(c[2], 0, '12:30', 'Full body'),
    session(c[1], 0, '17:30', 'Push'),
    session(c[3], 1, '06:30', 'Deadlift'),
    session(c[4], 1, '10:00', 'Core'),
    session(c[0], 2, '07:00', 'Upper body'),
    session(c[1], 2, '18:00', 'Pull'),
    session(c[2], 3, '12:30', 'Core'),
    session(c[3], 3, '06:30', 'Bench'),
    session(c[0], -1, '07:00', 'Full body', true),
    session(c[1], -1, '17:30', 'Legs', true),
  ];

  return {
    version: 1,
    settings: { trainerName: 'Coach', unit: 'kg', currency: '£', templates: starterTemplates(), exercises: [] },
    clients,
    sessions,
  };
}

// --- Store -----------------------------------------------------------------

const Store = {
  state: null,

  /** Record a change. It is saved to the cloud in the background. */
  commit(mutate) {
    mutate(this.state);
    Cloud.schedule();
    return true;
  },
  save() { Cloud.schedule(); return true; },

  resetToExamples() { this.state = seedData(); this.save(); },
  clearAll() { this.state = { version: 1, settings: this.state.settings, clients: [], sessions: [] }; this.save(); },

  get settings() { return this.state.settings; },
  get clients() { return this.state.clients; },
  get sessions() { return this.state.sessions; },
  get templates() { return (this.state.settings.templates ||= []); },
  get customExercises() { return (this.state.settings.exercises ||= []); },
  client(id) { return this.state.clients.find(c => c.id === id); },

  newClient(data) {
    return {
      id: uid(), name: '', goal: '', photo: null, hue: Math.floor(Math.random() * 360),
      phone: '', email: '', startDate: today(), notes: '',
      calorieTarget: 2200, proteinTarget: 140,
      workouts: [], progress: [], photos: [], mealPlan: [], packages: [], payments: [], checkins: [], habits: [], goals: [], prescribed: [],
      gymPlan: Object.fromEntries(DAYS.map(d => [d, { focus: 'Rest', notes: '' }])),
      ...data,
    };
  },
};
