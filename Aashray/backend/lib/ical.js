const { requireThat } = require('./domain');
const { addDays } = require('./calendar');
function parseDate(value) {
  requireThat(/^\d{8}$/.test(value), 'Calendar events must use all-day dates.');
  const iso =
    value.slice(0, 4) + '-' + value.slice(4, 6) + '-' + value.slice(6);
  requireThat(
    Number.isFinite(Date.parse(iso)) &&
      new Date(iso).toISOString().slice(0, 10) === iso,
    'Invalid calendar date.'
  );
  return iso;
}
function importedDays(raw, start) {
  requireThat(
    typeof raw === 'string' && raw.length <= 28000,
    'Paste a calendar up to 28 KB.'
  );
  const lines = raw
    .replace(/\r?\n[ \t]/g, '')
    .trim()
    .split(/\r?\n/);
  requireThat(
    lines[0] === 'BEGIN:VCALENDAR' && lines.at(-1) === 'END:VCALENDAR',
    'Expected an iCalendar file.'
  );
  let event = null;
  const days = new Set();
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      requireThat(!event, 'Nested event.');
      event = {};
      continue;
    }
    if (!event) continue;
    if (line === 'END:VEVENT') {
      requireThat(
        event.start && event.end && event.end > event.start,
        'Each event needs a valid start and exclusive end.'
      );
      if (!event.free)
        for (
          let d = event.start > start ? event.start : start;
          d < event.end;
          d = addDays(d, 1)
        ) {
          requireThat(
            d < addDays(start, 730),
            'Import supports the next two years.'
          );
          days.add(d);
        }
      event = null;
      continue;
    }
    requireThat(
      !/^(RRULE|RDATE|EXDATE|RECURRENCE-ID)[:;]/.test(line),
      'Expand repeating events before importing.'
    );
    if (/^DTSTART[:;]/.test(line) || /^DTEND[:;]/.test(line)) {
      const match = /^(DTSTART|DTEND)(?:;VALUE=DATE)?:(\d{8})$/.exec(line);
      requireThat(match, 'Only all-day calendar events are supported.');
      event[match[1] === 'DTSTART' ? 'start' : 'end'] = parseDate(match[2]);
    }
    if (line === 'STATUS:CANCELLED' || line === 'TRANSP:TRANSPARENT')
      event.free = true;
  }
  requireThat(!event, 'Calendar event is incomplete.');
  return [...days].sort();
}
module.exports = { parseDate, importedDays };
