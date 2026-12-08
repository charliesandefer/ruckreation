/**
 * A small iCalendar (.ics) reader for public venue calendars. It handles what those feeds
 * actually contain: folded lines, UTC / floating / TZID times, cancelled events, and simple
 * recurring events (DAILY, WEEKLY with BYDAY, MONTHLY on the same day, with INTERVAL, COUNT,
 * UNTIL, EXDATE and edited single occurrences). All-day events and any other recurrence rule
 * are not expanded: all-day events are skipped, and an unsupported rule yields only its first
 * occurrence.
 */

export interface IcsEvent {
  /** Stable per occurrence: the feed's UID, plus the start time for repeating events. */
  uid: string;
  title: string;
  startsAt: string;
  endsAt: string | null;
  location: string | null;
  url: string | null;
}

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

const DAY_MS = 86_400_000;
const MAX_OCCURRENCES = 1500;
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

export const isValidTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

function unfold(text: string): string[] {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

function parseLine(line: string): Prop | null {
  let inQuote = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQuote = !inQuote;
    else if (c === ':' && !inQuote) {
      colon = i;
      break;
    }
  }
  if (colon < 1) return null;
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const parts = head.match(/(?:[^;"]|"[^"]*")+/g) ?? [];
  const name = parts[0]?.toUpperCase();
  if (!name) return null;
  const params: Record<string, string> = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name, params, value };
}

const unescapeText = (s: string) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1').trim();

/** Offset (ms) of a time zone from UTC at a given instant. */
function tzOffset(utcMs: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(utcMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** Wall-clock time in a zone -> UTC milliseconds (handles DST by iterating once). */
export function localToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  let utc = guess - tzOffset(guess, tz);
  utc = guess - tzOffset(utc, tz);
  return utc;
}

interface Wall {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
  /** Zone the wall-clock time is in ('UTC' for Z times). */
  tz: string;
}

/** Parse a DATE-TIME value; null for all-day (DATE) or malformed values. */
function parseWall(p: Prop, fallbackTz: string): Wall | null {
  if (p.params.VALUE === 'DATE') return null;
  const m = p.value.trim().match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!m) return null;
  const tz = m[7] ? 'UTC' : p.params.TZID && isValidTimeZone(p.params.TZID) ? p.params.TZID : fallbackTz;
  return { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +m[6], tz };
}

const wallToUtc = (w: Wall) => (w.tz === 'UTC' ? Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) : localToUtc(w.y, w.mo, w.d, w.h, w.mi, w.s, w.tz));

function parseRule(value: string): Record<string, string> {
  return Object.fromEntries(
    value.split(';').map((kv) => {
      const [k, ...v] = kv.split('=');
      return [k.toUpperCase(), v.join('=')];
    }),
  );
}

/** Calendar date arithmetic on wall-clock dates (no time zone involved). */
const addDays = (w: Wall, n: number): Wall => {
  const t = new Date(Date.UTC(w.y, w.mo - 1, w.d + n));
  return { ...w, y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate() };
};
const weekday = (w: Wall) => new Date(Date.UTC(w.y, w.mo - 1, w.d)).getUTCDay();
const daysBetween = (a: Wall, b: Wall) => Math.round((Date.UTC(b.y, b.mo - 1, b.d) - Date.UTC(a.y, a.mo - 1, a.d)) / DAY_MS);

/** Occurrence start times (as wall-clock) of a repeating event, in order, up to `until` (UTC ms). */
function expand(start: Wall, rule: Record<string, string>, untilMs: number): Wall[] {
  const interval = Math.max(1, Number(rule.INTERVAL) || 1);
  const count = rule.COUNT ? Number(rule.COUNT) : Infinity;
  let ruleUntil = Infinity;
  if (rule.UNTIL) {
    const u = parseWall({ name: 'UNTIL', params: {}, value: rule.UNTIL.length === 8 ? `${rule.UNTIL}T235959Z` : rule.UNTIL }, start.tz);
    if (u) ruleUntil = wallToUtc(u);
  }
  const limit = Math.min(untilMs, ruleUntil);
  const out: Wall[] = [];
  const push = (w: Wall) => {
    if (out.length >= count || out.length >= MAX_OCCURRENCES) return false;
    if (wallToUtc(w) > limit) return false;
    out.push(w);
    return true;
  };

  const freq = rule.FREQ;
  if (freq === 'DAILY') {
    for (let i = 0; push(addDays(start, i * interval)); i++);
  } else if (freq === 'WEEKLY') {
    const days = (rule.BYDAY ? rule.BYDAY.split(',') : [WEEKDAYS[weekday(start)]]).map((c) => WEEKDAYS.indexOf(c));
    if (days.some((d) => d < 0)) return [start]; // ordinals like 1MO are not supported
    const sorted = [...new Set(days)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)); // weeks start Monday
    const mondayOffset = (weekday(start) + 6) % 7;
    const weekStart = addDays(start, -mondayOffset);
    for (let k = 0; k < MAX_OCCURRENCES; k++) {
      let stop = false;
      for (const wd of sorted) {
        const w = addDays(weekStart, k * interval * 7 + ((wd + 6) % 7));
        if (daysBetween(start, w) < 0) continue;
        if (!push(w)) {
          stop = true;
          break;
        }
      }
      if (stop) break;
    }
  } else if (freq === 'MONTHLY' && !rule.BYDAY && !rule.BYSETPOS) {
    for (let k = 0; k < MAX_OCCURRENCES; k++) {
      const t = new Date(Date.UTC(start.y, start.mo - 1 + k * interval, 1));
      const y = t.getUTCFullYear();
      const mo = t.getUTCMonth() + 1;
      if (new Date(Date.UTC(y, mo - 1, start.d)).getUTCMonth() !== mo - 1) continue; // e.g. no 31st
      if (!push({ ...start, y, mo, d: start.d })) break;
    }
  } else {
    return [start];
  }
  return out;
}

/** Events starting between `from` and `to` (UTC), with repeating events expanded. */
export function parseIcs(text: string, opts: { from: Date; to: Date; defaultTimeZone: string }): IcsEvent[] {
  const fallbackTz = isValidTimeZone(opts.defaultTimeZone) ? opts.defaultTimeZone : 'UTC';
  const blocks: Prop[][] = [];
  let cur: Prop[] | null = null;
  let nested = 0;
  for (const raw of unfold(text)) {
    const p = parseLine(raw);
    if (!p) continue;
    if (p.name === 'BEGIN') {
      if (p.value.toUpperCase() === 'VEVENT' && !cur) cur = [];
      else if (cur) nested++;
    } else if (p.name === 'END') {
      if (p.value.toUpperCase() === 'VEVENT' && cur && nested === 0) {
        blocks.push(cur);
        cur = null;
      } else if (cur && nested > 0) nested--;
    } else if (cur && nested === 0) {
      cur.push(p);
    }
  }

  const fromMs = opts.from.getTime();
  const toMs = opts.to.getTime();
  const get = (props: Prop[], name: string) => props.find((p) => p.name === name);

  // Edited single occurrences replace the matching generated one.
  const replaced = new Set<string>();
  for (const props of blocks) {
    const rid = get(props, 'RECURRENCE-ID');
    const uid = get(props, 'UID')?.value;
    const w = rid && parseWall(rid, fallbackTz);
    if (uid && w) replaced.add(`${uid}|${wallToUtc(w)}`);
  }

  const out: IcsEvent[] = [];
  for (const props of blocks) {
    const uid = get(props, 'UID')?.value.trim();
    const title = unescapeText(get(props, 'SUMMARY')?.value ?? '');
    const dtstart = get(props, 'DTSTART');
    if (!uid || !title || !dtstart) continue;
    if (get(props, 'STATUS')?.value.trim().toUpperCase() === 'CANCELLED') continue;
    const start = parseWall(dtstart, fallbackTz);
    if (!start) continue; // all-day or malformed
    const dtend = get(props, 'DTEND');
    const endW = dtend && parseWall(dtend, start.tz);
    const startMs = wallToUtc(start);
    const durationMs = endW ? Math.max(0, wallToUtc(endW) - startMs) : null;
    const location = unescapeText(get(props, 'LOCATION')?.value ?? '') || null;
    const urlRaw = get(props, 'URL')?.value.trim();
    const url = urlRaw && /^https?:\/\//i.test(urlRaw) ? urlRaw : null;
    const isOverride = !!get(props, 'RECURRENCE-ID');

    const rrule = get(props, 'RRULE');
    const exdates = new Set<number>();
    for (const ex of props.filter((p) => p.name === 'EXDATE')) {
      for (const v of ex.value.split(',')) {
        const w = parseWall({ ...ex, value: v }, fallbackTz);
        if (w) exdates.add(wallToUtc(w));
      }
    }

    const occurrences = rrule && !isOverride ? expand(start, parseRule(rrule.value), toMs) : [start];
    for (const w of occurrences) {
      const s = wallToUtc(w);
      if (s < fromMs || s > toMs) continue;
      if (exdates.has(s) || (!isOverride && replaced.has(`${uid}|${s}`))) continue;
      const iso = new Date(s).toISOString();
      out.push({
        uid: rrule || isOverride ? `${uid}@${iso}` : uid,
        title,
        startsAt: iso,
        endsAt: durationMs === null ? null : new Date(s + durationMs).toISOString(),
        location,
        url,
      });
    }
  }
  return out.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}
