const { requireThat, today } = require('./domain');
function addDays(day, count) {
  return new Date(Date.parse(day) + count * 86400000)
    .toISOString()
    .slice(0, 10);
}
function monthDays(month) {
  requireThat(
    typeof month === 'string' &&
      /^\d{4}-(0[1-9]|1[0-2])$/.test(month) &&
      month >= '1970-01' &&
      month <= '9998-12',
    'Choose a valid calendar month.'
  );
  const result = [];
  for (let day = month + '-01'; day.startsWith(month); day = addDays(day, 1))
    result.push(day);
  return result;
}
function flexibleRanges(input, now = new Date()) {
  const current = today('Asia/Kolkata', now);
  const length = { weekend: 2, week: 7 }[input.flexible];
  requireThat(length === 2 || length === 7, 'Choose a weekend or a week.');
  const anyMonth = input.horizon === 'year';
  requireThat(
    !input.horizon || (anyMonth && !input.month),
    'Choose a specific month or any month.'
  );
  const starts = input.month
    ? monthDays(input.month)
    : Array.from({ length: anyMonth ? 365 : 90 }, (_, i) =>
        addDays(current, i)
      );
  return starts
    .filter(
      (day) =>
        day >= current && (length !== 2 || new Date(day).getUTCDay() === 5)
    )
    .map((day) => Array.from({ length }, (_, i) => addDays(day, i)));
}
module.exports = { monthDays, addDays, flexibleRanges };
