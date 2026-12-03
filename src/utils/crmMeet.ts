/**
 * Meetings: suggested time slots from business hours and a busy list, a standards-based .ics invite (iCalendar RFC 5545,
 * METHOD:REQUEST per iTIP RFC 5546) and an .ics reader for importing busy time. All times are Asia/Manila (UTC+8, no DST).
 */

const H = 3_600_000;
const MANILA = 8 * H;
const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export interface MeetingRules {
  /** 1 = Monday ... 7 = Sunday. */
  days: number[];
  /** Minutes after midnight, Manila time. */
  startMin: number;
  endMin: number;
  durationMin: number;
  bufferMin: number;
  link: string;
}
export const DEFAULT_MEETING_RULES: MeetingRules = { days: [1, 2, 3, 4, 5], startMin: 9 * 60, endMin: 17 * 60, durationMin: 30, bufferMin: 15, link: '' };

export interface BusyItem { start: string; end: string; label: string }
export interface Slot { startMs: number; endMs: number; label: string }

/** Manila wall-clock parts of an instant. dow: 1 = Monday ... 7 = Sunday. */
export function manilaParts(ms: number) {
  const d = new Date(ms + MANILA);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), min: d.getUTCMinutes(), dow: d.getUTCDay() === 0 ? 7 : d.getUTCDay() };
}
/** Instant of a Manila wall-clock time. */
export const fromManila = (y: number, m: number, d: number, h = 0, min = 0): number => Date.UTC(y, m - 1, d, h, min) - MANILA;
export const toManilaIso = (ms: number): string => { const p = manilaParts(ms); return `${p.y}-${pad(p.m)}-${pad(p.d)}T${pad(p.h)}:${pad(p.min)}:00+08:00`; };
export const parseIso = (iso: string): number => Date.parse(iso);

const DAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const clock = (h: number, min: number) => `${((h + 11) % 12) + 1}:${pad(min)} ${h < 12 ? 'AM' : 'PM'}`;
export function slotLabel(startMs: number, endMs: number): string {
  const s = manilaParts(startMs);
  const e = manilaParts(endMs);
  return `${DAY[s.dow - 1]} ${s.d} ${MON[s.m - 1]} ${s.y}, ${clock(s.h, s.min)} to ${clock(e.h, e.min)} (Manila time)`;
}

const busyMs = (b: BusyItem[]) => b.map((x) => ({ s: parseIso(x.start), e: parseIso(x.end) })).filter((x) => Number.isFinite(x.s) && Number.isFinite(x.e) && x.e > x.s);

/**
 * Up to `count` free slots in the next `lookaheadDays` days, spread over different days first.
 * A slot is free when it, plus the buffer on both sides, does not touch any busy period; it starts on the half hour.
 */
export function suggestSlots(opts: { now: number; rules: MeetingRules; busy: BusyItem[]; count?: number; lookaheadDays?: number; leadHours?: number }): Slot[] {
  const { rules, now } = opts;
  const count = opts.count ?? 3;
  const earliest = now + (opts.leadHours ?? 4) * H;
  const busy = busyMs(opts.busy);
  const buf = rules.bufferMin * 60_000;
  const dur = rules.durationMin * 60_000;
  const today = manilaParts(now);
  const perDay: Slot[][] = [];
  for (let i = 0; i <= (opts.lookaheadDays ?? 14); i++) {
    const dayStart = fromManila(today.y, today.m, today.d + i);
    const p = manilaParts(dayStart);
    if (!rules.days.includes(p.dow)) continue;
    const slots: Slot[] = [];
    for (let t = rules.startMin; t + rules.durationMin <= rules.endMin; t += 30) {
      const s = dayStart + t * 60_000;
      const e = s + dur;
      if (s < earliest) continue;
      if (busy.some((b) => s < b.e + buf && e > b.s - buf)) continue;
      slots.push({ startMs: s, endMs: e, label: slotLabel(s, e) });
    }
    if (slots.length) perDay.push(slots);
  }
  const out: Slot[] = [];
  const dayKey = (ms: number) => { const p = manilaParts(ms); return `${p.y}-${p.m}-${p.d}`; };
  for (let round = 0; out.length < count && round < 6; round++) {
    for (const day of perDay) {
      // first round: the earliest slot of each day. Later rounds: a slot at least 2 hours after the last one picked that day.
      const prev = out.filter((o) => dayKey(o.startMs) === dayKey(day[0].startMs)).pop();
      const pick = day.find((s) => !prev || s.startMs >= prev.endMs + 2 * H);
      if (pick && !out.includes(pick)) out.push(pick);
      if (out.length >= count) break;
    }
  }
  return out.sort((a, b) => a.startMs - b.startMs).slice(0, count);
}

// ───────────────────────────── ICS ─────────────────────────────

/** RFC 5545 TEXT escaping. */
export const icsEscape = (s: string): string => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Lines longer than 75 octets are folded with CRLF + space; never inside a multi-byte character. */
export function foldLine(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let cur = '';
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > limit) { parts.push(cur); cur = ''; bytes = 0; limit = 74; }
    cur += ch;
    bytes += n;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}

const local = (ms: number) => { const p = manilaParts(ms); return `${p.y}${pad(p.m)}${pad(p.d)}T${pad(p.h)}${pad(p.min)}00`; };
const utc = (ms: number) => { const d = new Date(ms); return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`; };

export interface IcsInput {
  uid: string;
  startMs: number;
  endMs: number;
  summary: string;
  description?: string;
  link?: string;
  organizer: { name: string; email: string };
  attendee: { name: string; email: string };
  sequence?: number;
  nowMs?: number;
}

const cn = (s: string) => `"${s.replace(/["\r\n]/g, '').slice(0, 100)}"`;

export function buildIcs(i: IcsInput): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'PRODID:-//BiDOCS//CRM Meeting//EN',
    'VERSION:2.0',
    'CALSCALE:GREGORIAN',
    'METHOD:REQUEST',
    'BEGIN:VTIMEZONE',
    'TZID:Asia/Manila',
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:+0800',
    'TZOFFSETTO:+0800',
    'TZNAME:PST',
    'END:STANDARD',
    'END:VTIMEZONE',
    'BEGIN:VEVENT',
    `UID:${i.uid.replace(/[\r\n]/g, '')}`,
    `DTSTAMP:${utc(i.nowMs ?? Date.now())}`,
    `DTSTART;TZID=Asia/Manila:${local(i.startMs)}`,
    `DTEND;TZID=Asia/Manila:${local(i.endMs)}`,
    `SUMMARY:${icsEscape(i.summary)}`,
    ...(i.description ? [`DESCRIPTION:${icsEscape(i.description)}`] : []),
    ...(i.link ? [`URL:${i.link.replace(/[\r\n]/g, '')}`, `LOCATION:${icsEscape(i.link)}`] : []),
    `ORGANIZER;CN=${cn(i.organizer.name || i.organizer.email)}:mailto:${i.organizer.email}`,
    `ATTENDEE;CN=${cn(i.attendee.name || i.attendee.email)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${i.attendee.email}`,
    `SEQUENCE:${i.sequence ?? 0}`,
    'STATUS:CONFIRMED',
    'TRANSP:OPAQUE',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}

/** Busy periods from an .ics file (VEVENTs with UTC, Asia/Manila / floating, or all-day times). Cancelled and "free" events are skipped. */
export function parseIcsBusy(text: string): BusyItem[] {
  const unfolded = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const out: BusyItem[] = [];
  let ev: Record<string, { params: string; value: string }> | null = null;
  for (const line of unfolded) {
    if (line === 'BEGIN:VEVENT') { ev = {}; continue; }
    if (line === 'END:VEVENT' && ev) {
      const item = eventToBusy(ev);
      if (item) out.push(item);
      ev = null;
      continue;
    }
    if (!ev) continue;
    const c = line.indexOf(':');
    if (c < 0) continue;
    const [name, ...params] = line.slice(0, c).split(';');
    ev[name.toUpperCase()] = { params: params.join(';').toUpperCase(), value: line.slice(c + 1) };
  }
  return out;
}

function icsTime(v: { params: string; value: string }): { ms: number; allDay: boolean } | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?)?(Z)?$/.exec(v.value.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (m[4] === undefined) return { ms: fromManila(y, mo, d), allDay: true };
  const h = Number(m[4]);
  const mi = Number(m[5]);
  return { ms: m[7] ? Date.UTC(y, mo - 1, d, h, mi, Number(m[6] || 0)) : fromManila(y, mo, d, h, mi), allDay: false };
}

function eventToBusy(ev: Record<string, { params: string; value: string }>): BusyItem | null {
  if (/CANCELLED/i.test(ev.STATUS?.value || '') || /TRANSPARENT/i.test(ev.TRANSP?.value || '') || !ev.DTSTART) return null;
  const s = icsTime(ev.DTSTART);
  if (!s) return null;
  let e = ev.DTEND ? icsTime(ev.DTEND)?.ms : undefined;
  if (e === undefined) {
    const dm = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(ev.DURATION?.value || '');
    e = s.ms + (dm ? ((Number(dm[1] || 0) * 24 + Number(dm[2] || 0)) * 60 + Number(dm[3] || 0)) * 60_000 : s.allDay ? 24 * H : H);
  }
  if (!(e > s.ms)) return null;
  return { start: toManilaIso(s.ms), end: toManilaIso(e), label: (ev.SUMMARY?.value || 'Busy').replace(/\\n/g, ' ').replace(/\\([,;\\])/g, '$1').slice(0, 80) };
}
