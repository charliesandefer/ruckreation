import { describe, expect, it } from 'vitest';
import { localToUtc, parseIcs } from '../server/events/ical.ts';

const wrap = (...events: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events, 'END:VCALENDAR'].join('\r\n');
const vevent = (...lines: string[]) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'].join('\r\n');
const win = { from: new Date('2026-12-08T00:00:00Z'), to: new Date('2027-04-30T00:00:00Z'), defaultTimeZone: 'America/Chicago' };
const starts = (text: string, opts = win) => parseIcs(text, opts).map((e) => e.startsAt);

describe('localToUtc', () => {
  it('applies standard and daylight offsets', () => {
    expect(new Date(localToUtc(2026, 12, 20, 19, 30, 0, 'America/Chicago')).toISOString()).toBe('2026-12-21T01:30:00.000Z'); // CST, UTC-6
    expect(new Date(localToUtc(2027, 7, 4, 19, 30, 0, 'America/Chicago')).toISOString()).toBe('2027-07-05T00:30:00.000Z'); // CDT, UTC-5
    expect(new Date(localToUtc(2026, 12, 20, 12, 0, 0, 'Asia/Tokyo')).toISOString()).toBe('2026-12-20T03:00:00.000Z');
  });
});

describe('parseIcs basics', () => {
  it('reads UTC, TZID and floating times', () => {
    const text = wrap(
      vevent('UID:a', 'SUMMARY:UTC show', 'DTSTART:20261220T020000Z', 'DTEND:20261220T040000Z'),
      vevent('UID:b', 'SUMMARY:Zoned', 'DTSTART;TZID=America/New_York:20261220T190000'),
      vevent('UID:c', 'SUMMARY:Floating', 'DTSTART:20261220T190000'),
    );
    const out = parseIcs(text, win);
    const by = Object.fromEntries(out.map((e) => [e.uid, e]));
    expect(by.a).toMatchObject({ startsAt: '2026-12-20T02:00:00.000Z', endsAt: '2026-12-20T04:00:00.000Z' });
    expect(by.b.startsAt).toBe('2026-12-21T00:00:00.000Z'); // 19:00 EST
    expect(by.c.startsAt).toBe('2026-12-21T01:00:00.000Z'); // 19:00 in the feed's default zone (Chicago)
    expect(by.b.endsAt).toBeNull();
  });

  it('unfolds long lines, unescapes text and keeps only http(s) URLs', () => {
    const text = wrap(
      vevent('UID:a', 'SUMMARY:Jazz\\, blues \\& more at the\r\n  Long Name Hall', 'LOCATION:Room 2\\nAustin', 'URL:https://venue.example/e/1', 'DTSTART:20261220T020000Z'),
      vevent('UID:b', 'SUMMARY:Bad link', 'URL:javascript:alert(1)', 'DTSTART:20261221T020000Z'),
    );
    const [a, b] = parseIcs(text, win);
    expect(a.title).toBe('Jazz, blues \\& more at the Long Name Hall');
    expect(a.location).toBe('Room 2\nAustin');
    expect(a.url).toBe('https://venue.example/e/1');
    expect(b.url).toBeNull();
  });

  it('skips cancelled, all-day, titleless and out-of-window events, and ignores alarms inside events', () => {
    const text = wrap(
      vevent('UID:1', 'SUMMARY:Cancelled', 'STATUS:CANCELLED', 'DTSTART:20261220T020000Z'),
      vevent('UID:2', 'SUMMARY:All day', 'DTSTART;VALUE=DATE:20261220'),
      vevent('UID:3', 'DTSTART:20261220T020000Z'),
      vevent('UID:4', 'SUMMARY:Past', 'DTSTART:20200101T020000Z'),
      vevent('UID:5', 'SUMMARY:Far future', 'DTSTART:20300101T020000Z'),
      vevent('UID:6', 'SUMMARY:Kept', 'DTSTART:20261222T020000Z', 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Reminder', 'TRIGGER:-PT15M', 'END:VALARM'),
    );
    const out = parseIcs(text, win);
    expect(out.map((e) => e.uid)).toEqual(['6']);
    expect(out[0].title).toBe('Kept');
  });

  it('survives garbage', () => {
    expect(parseIcs('', win)).toEqual([]);
    expect(parseIcs('hello world', win)).toEqual([]);
    expect(parseIcs(wrap(vevent('UID:x', 'SUMMARY:Bad date', 'DTSTART:soon')), win)).toEqual([]);
    expect(parseIcs(wrap(vevent('UID:x', 'SUMMARY:Unknown zone', 'DTSTART;TZID=Central Standard Time:20261220T190000')), win)[0].startsAt).toBe('2026-12-21T01:00:00.000Z'); // falls back to the feed's zone
  });
});

describe('repeating events', () => {
  it('weekly on given days, keeping the local time across the daylight-saving change', () => {
    const text = wrap(
      vevent('UID:t', 'SUMMARY:Trivia', 'DTSTART;TZID=America/Chicago:20270301T190000', 'RRULE:FREQ=WEEKLY;BYDAY=MO,TH;COUNT=5'),
    );
    expect(starts(text)).toEqual([
      '2027-03-02T01:00:00.000Z', // Mon Mar 1, CST
      '2027-03-05T01:00:00.000Z', // Thu Mar 4, CST
      '2027-03-09T01:00:00.000Z', // Mon Mar 8, still CST (clocks change Sunday Mar 14)
      '2027-03-12T01:00:00.000Z', // Thu Mar 11
      '2027-03-16T00:00:00.000Z', // Mon Mar 15, now CDT: the same 19:00 local is an hour earlier in UTC
    ]);
  });

  it('defaults to the start day, honours INTERVAL, UNTIL and EXDATE, and gives unique ids', () => {
    const text = wrap(
      vevent(
        'UID:r',
        'SUMMARY:Run club',
        'DTSTART:20261210T000000Z',
        'RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20270115T000000Z',
        'EXDATE:20261224T000000Z',
      ),
    );
    const out = parseIcs(text, win);
    expect(out.map((e) => e.startsAt.slice(0, 10))).toEqual(['2026-12-10', '2027-01-07']); // Dec 24 excluded, Jan 21 past UNTIL
    expect(new Set(out.map((e) => e.uid)).size).toBe(out.length);
    expect(out[0].uid.startsWith('r@')).toBe(true);
  });

  it('daily and monthly', () => {
    const daily = wrap(vevent('UID:d', 'SUMMARY:Daily', 'DTSTART:20261210T180000Z', 'RRULE:FREQ=DAILY;COUNT=3'));
    expect(starts(daily).map((s) => s.slice(0, 10))).toEqual(['2026-12-10', '2026-12-11', '2026-12-12']);
    const monthly = wrap(vevent('UID:m', 'SUMMARY:Market', 'DTSTART:20261031T180000Z', 'RRULE:FREQ=MONTHLY;COUNT=4'));
    // Months without a 31st are skipped. COUNT=4 is Oct 31, Dec 31, Jan 31, Mar 31; Oct is before the window.
    expect(starts(monthly).map((s) => s.slice(0, 10))).toEqual(['2026-12-31', '2027-01-31', '2027-03-31']);
  });

  it('an edited single occurrence replaces the generated one', () => {
    const text = wrap(
      vevent('UID:w', 'SUMMARY:Weekly', 'DTSTART:20261210T180000Z', 'RRULE:FREQ=WEEKLY;COUNT=3'),
      vevent('UID:w', 'SUMMARY:Weekly (moved)', 'RECURRENCE-ID:20261217T180000Z', 'DTSTART:20261218T200000Z'),
    );
    const out = parseIcs(text, win);
    expect(out.map((e) => [e.startsAt, e.title])).toEqual([
      ['2026-12-10T18:00:00.000Z', 'Weekly'],
      ['2026-12-18T20:00:00.000Z', 'Weekly (moved)'],
      ['2026-12-24T18:00:00.000Z', 'Weekly'],
    ]);
  });

  it('an unsupported rule yields just the first occurrence instead of guessing', () => {
    const text = wrap(vevent('UID:y', 'SUMMARY:Odd', 'DTSTART:20261210T180000Z', 'RRULE:FREQ=MONTHLY;BYDAY=2TU'));
    expect(starts(text)).toEqual(['2026-12-10T18:00:00.000Z']);
  });

  it('never runs away on an endless rule', () => {
    const text = wrap(vevent('UID:z', 'SUMMARY:Forever', 'DTSTART:20261210T180000Z', 'RRULE:FREQ=DAILY'));
    const out = parseIcs(text, { ...win, to: new Date('2027-01-10T00:00:00Z') });
    expect(out.length).toBe(31); // Dec 10 .. Jan 9, nothing past the window
  });
});
