// ---------------------------------------------------------------------------
// Voice logging: turns a spoken (or typed) workout into exercise rows.
// e.g. "bench press 3 sets of 10 at 60 kilos, then squats 4 by 8 at 100"
// The parser is plain text in, rows out, so it also works with keyboard dictation.
// ---------------------------------------------------------------------------
const Voice = (() => {
  const SMALL = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
    thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
  const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  const isNumWord = w => w in SMALL || w in TENS || w === 'hundred';

  /** "one hundred and forty two point five" -> "142.5" */
  function wordsToNumbers(text) {
    const t = text.split(/\s+/).filter(Boolean), out = [];
    let i = 0;
    while (i < t.length) {
      if (!isNumWord(t[i])) { out.push(t[i]); i++; continue; }
      let n = 0;
      while (i < t.length) {
        const w = t[i];
        if (w in SMALL) n += SMALL[w];
        else if (w in TENS) n += TENS[w];
        else if (w === 'hundred') n = (n || 1) * 100;
        else if (w === 'and' && n >= 100 && isNumWord(t[i + 1] || '')) { i++; continue; }
        else break;
        i++;
        // "five five" is two numbers (e.g. 5 by 5), not 10
        if ((w in SMALL) && (t[i] in SMALL)) break;
      }
      if (t[i] === 'point' && (t[i + 1] in SMALL)) { n = parseFloat(`${n}.${SMALL[t[i + 1]]}`); i += 2; }
      out.push(String(n));
    }
    return out.join(' ');
  }

  // Common ways of saying an exercise -> the library name
  const ALIASES = {
    'squat': 'Back squat', 'barbell squat': 'Back squat', 'bench': 'Bench press', 'flat bench': 'Bench press',
    'rdl': 'Romanian deadlift', 'stiff leg deadlift': 'Romanian deadlift', 'ohp': 'Overhead press', 'shoulder press': 'Overhead press',
    'military press': 'Overhead press', 'pullup': 'Pull-ups', 'pull up': 'Pull-ups', 'chinup': 'Chin-ups', 'chin up': 'Chin-ups',
    'pushup': 'Push-ups', 'push up': 'Push-ups', 'press up': 'Push-ups', 'row': 'Barbell row', 'curl': 'Bicep curls', 'bicep curl': 'Bicep curls',
    'biceps curl': 'Bicep curls', 'lunge': 'Walking lunges', 'dip': 'Tricep dips', 'pulldown': 'Lat pulldown', 'lat pull down': 'Lat pulldown',
    'plank': 'Plank (secs)', 'kb swing': 'Kettlebell swings', 'kettlebell swing': 'Kettlebell swings', 'side raise': 'Lateral raises',
    'lateral raise': 'Lateral raises', 'pushdown': 'Tricep pushdown', 'tricep push down': 'Tricep pushdown', 'split squat': 'Bulgarian split squat',
    'hip thrust': 'Hip thrust', 'farmer walk': 'Farmer carry', 'farmers walk': 'Farmer carry', 'farmer carry': 'Farmer carry', 'glute bridge': 'Glute bridge', 'calf raise': 'Calf raises', 'face pull': 'Face pulls',
  };
  const FILLER = new Set(['i', 'did', 'do', 'done', 'we', 'he', 'she', 'they', 'then', 'and', 'of', 'at', 'with', 'for', 'the', 'a', 'an', 'set', 'rep',
    'kg', 'kilo', 'kilogram', 'lb', 'pound', 'x', 'by', 'time', 'on', 'using', 'second', 'sec', 'minute', 'min', 'bodyweight', 'body', 'weight', 'next',
    'after', 'that', 'followed', 'my', 'some', 'just', 'um', 'uh', 'okay', 'ok', 'so', 'it', 'was', 'were', 'got', 'each', 'per', 'side', 'total', 'in', 'to', 'metre', 'meter', 'yard', 'step', 'lap', 'round']);

  /** Lower case, digits split from units, plurals removed, so matching is forgiving. */
  function normalise(s) {
    return wordsToNumbers(String(s).toLowerCase()
      .replace(/\(.*?\)/g, ' ')
      .replace(/[×*]/g, ' x ')
      .replace(/(\d)\s*x\s*(\d)/g, '$1 x $2')
      .replace(/(\d)([a-z])/g, '$1 $2')
      .replace(/([a-z])(\d)/g, '$1 $2')
      .replace(/[-–—/]/g, ' ')
      .replace(/[^a-z0-9.\s]/g, ' '))
      .replace(/(\d+) and a half/g, (_, n) => String(+n + 0.5))
      .replace(/(\d+) point (\d)/g, '$1.$2')
      .split(/\s+/).filter(Boolean)
      .map(w => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
      .join(' ');
  }

  const titleCase = s => s.replace(/\b\w/g, c => c.toUpperCase());
  const round = (v, step = 0.5) => Math.round(v / step) * step;

  /** Finds exercise names in normalised text; longest match wins. */
  function findNames(text, dict) {
    const hits = [];
    dict.forEach(([key, name]) => {
      const re = new RegExp(`(?:^|\\s)${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$)`, 'g');
      let m;
      while ((m = re.exec(text))) {
        const start = m.index + (m[0].startsWith(' ') ? 1 : 0);
        hits.push({ start, end: start + key.length, name });
      }
    });
    hits.sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start);
    const picked = [];
    hits.forEach(h => { if (!picked.some(p => h.start < p.end && p.start < h.end)) picked.push(h); });
    return picked.sort((a, b) => a.start - b.start);
  }

  /** Sets, reps and weight from one exercise's words. */
  function readNumbers(text, appUnit) {
    let s = ` ${text} `, sets = null, reps = null, weight = null, spokenUnit = null;
    const take = (re, fn) => { const m = s.match(re); if (m) { fn(m); s = s.replace(m[0], ' '); } return !!m; };
    const NUM = '(\\d+(?:\\.\\d+)?)';
    if (/\bbody ?weight\b|\bbw\b/.test(s)) weight = 0;
    // Several sets at different weights: "60 for 10, 70 for 8, 80 for 6"
    const pairs = [...s.matchAll(new RegExp(`${NUM}\\s*(kg|kilo|kilogram|lb|pound)?\\s*for\\s*(\\d+)`, 'g'))];
    if (pairs.length >= 2) {
      const best = pairs.reduce((a, b) => (+b[1] > +a[1] ? b : a));
      sets = pairs.length; weight = +best[1]; reps = +best[3]; spokenUnit = best[2] || null;
      pairs.forEach(p => { s = s.replace(p[0], ' '); });
    }
    take(/(\d+)\s*(?:x|by|time)\s*(\d+)/, m => { sets ??= +m[1]; reps ??= +m[2]; });
    take(/(\d+)\s*set\b(?:\s*of\s*(\d+))?/, m => { sets ??= +m[1]; if (m[2]) reps ??= +m[2]; });
    take(/(\d+)\s*(?:rep|repetition)\b/, m => { reps ??= +m[1]; });
    take(/(\d+)\s*(?:second|sec)\b/, m => { reps ??= +m[1]; });
    take(/(\d+)\s*(?:minute|min)\b/, m => { reps ??= +m[1]; });
    take(/(\d+)\s*(?:metre|meter|m|yard|step|lap|round)\b/, m => { reps ??= +m[1]; });
    take(new RegExp(`${NUM}\\s*(kg|kilo|kilogram|lb|pound)\\b`), m => { if (weight == null) { weight = +m[1]; spokenUnit = m[2]; } });
    take(new RegExp(`(?:at|with|using|on)\\s*${NUM}`), m => { weight ??= +m[1]; });
    if (pairs.length === 1) take(new RegExp(`${NUM}\\s*for\\s*(\\d+)`), m => { weight ??= +m[1]; reps ??= +m[2]; });
    // Whatever numbers are left fill the gaps in order: sets, reps, weight
    const rest = [...s.matchAll(/\d+(?:\.\d+)?/g)].map(m => +m[0]);
    if (sets != null && reps != null) { if (weight == null && rest.length) weight = rest[0]; }
    else if (rest.length === 1 && sets == null && reps == null) reps = rest[0];
    else rest.forEach(n => { if (sets == null) sets = n; else if (reps == null) reps = n; else if (weight == null) weight = n; });
    if (weight && spokenUnit) {
      const lb = /^(lb|pound)/.test(spokenUnit);
      if (lb && appUnit === 'kg') weight = round(weight * 0.45359);
      if (!lb && appUnit === 'lb') weight = round(weight * 2.20462);
    }
    return { sets: sets ?? (reps != null ? 1 : null), reps, weight };
  }

  /**
   * Parses a spoken workout into [{ name, sets, reps, weight }].
   * names: exercise names to recognise (library + custom + used before).
   */
  function parse(text, { names = [], unit = 'kg' } = {}) {
    const dict = new Map();
    names.forEach(n => { const k = normalise(n); if (k) dict.set(k, n); });
    Object.entries(ALIASES).forEach(([k, n]) => { const nk = normalise(k); if (!dict.has(nk)) dict.set(nk, names.find(x => x.toLowerCase() === n.toLowerCase()) || n); });
    const entries = [...dict.entries()];

    // Split on spoken separators, then let segments with no exercise name join their neighbour
    const parts = String(text).split(/\b(?:and then|then|next up|next|after that|followed by|new exercise)\b|[,;\n]|\.(?!\d)/i)
      .map(normalise).filter(p => p.trim());
    const segs = [];
    parts.forEach(p => {
      const hits = findNames(p, entries);
      if (!hits.length) {
        if (segs.length) segs[segs.length - 1].text += ' ' + p;
        else segs.push({ text: p, pending: true });
        return;
      }
      // Several names in one part: split at each name
      hits.forEach((h, i) => {
        const end = i + 1 < hits.length ? hits[i + 1].start : p.length;
        const lead = i === 0 ? p.slice(0, h.start) : '';
        const body = lead + ' ' + p.slice(h.end, end);
        if (i === 0 && segs.length && segs[segs.length - 1].pending) {
          const prev = segs.pop();
          segs.push({ name: h.name, text: prev.text + ' ' + body });
        } else segs.push({ name: h.name, text: body });
      });
    });

    return segs.map(seg => {
      let name = seg.name;
      if (!name) {
        const words = seg.text.split(/\s+/).filter(w => w && !/^\d/.test(w) && !FILLER.has(w));
        if (!words.length) return null;
        name = titleCase(words.join(' '));
      }
      const n = readNumbers(seg.text, unit);
      if (n.sets == null && n.reps == null && n.weight == null && seg.name == null) return null;
      return { name, sets: n.sets ?? 0, reps: n.reps ?? 0, weight: n.weight ?? 0 };
    }).filter(Boolean);
  }

  // --- Speech recognition (Chrome, Edge, Safari) ---
  const Recognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
  let rec = null;

  /** Starts listening. onText(finalText, interimText) is called as words arrive; onEnd(reason) when it stops. */
  function start({ onText, onEnd, lang }) {
    if (!Recognition) return false;
    stop();
    rec = new Recognition();
    rec.lang = lang || navigator.language || 'en-GB';
    rec.continuous = true;
    rec.interimResults = true;
    let finalText = '';
    rec.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += (finalText ? ' ' : '') + r[0].transcript.trim();
        else interim += r[0].transcript;
      }
      onText(finalText, interim.trim());
    };
    let error = null;
    rec.onerror = e => { error = e.error; };
    rec.onend = () => { rec = null; onEnd(error); };
    try { rec.start(); } catch { rec = null; return false; }
    return true;
  }
  function stop() { if (rec) { try { rec.stop(); } catch { /* already stopped */ } } }

  return { parse, normalise, wordsToNumbers, start, stop, supported: !!Recognition, listening: () => !!rec };
})();
if (typeof module !== 'undefined') module.exports = Voice;
