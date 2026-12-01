// Apply one seasonal price to many of a host's listings at once. Each listing is updated with a
// single atomic query that refuses overlap and the 100-rule cap, so a concurrent edit cannot slip
// through and one bad listing never blocks the others.
const { requireThat, integer } = require('./domain');
const Home = require('../models/home');
const MAX_HOMES = 50;
function parse(body) {
  const ids = [].concat(body.homeIds || []);
  requireThat(ids.length >= 1 && ids.length <= MAX_HOMES, 'Choose between 1 and ' + MAX_HOMES + ' listings.');
  requireThat(ids.every((i) => /^[a-f0-9]{24}$/i.test(i)), 'Invalid listing selection.');
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const { start, end } = body;
  requireThat(day.test(start || '') && day.test(end || '') && !Number.isNaN(Date.parse(start)) && !Number.isNaN(Date.parse(end)), 'Enter valid dates.');
  requireThat(start < end && (Date.parse(end) - Date.parse(start)) / 86400000 <= 366, 'Choose a range up to one year.');
  return { ids: [...new Set(ids)], start, end, nightlyMinor: integer(body.rupees, 1, 9999999) * 100 };
}
async function apply(hostId, input, model = Home) {
  const { ids, start, end, nightlyMinor } = input;
  const owned = await model.find({ _id: { $in: ids }, hostId }).select('_id houseName').lean();
  const names = new Map(owned.map((h) => [String(h._id), h.houseName]));
  const applied = [], skipped = [];
  for (const id of ids) {
    if (!names.has(id)) { skipped.push({ id, reason: 'Not one of your listings.' }); continue; }
    const r = await model.updateOne(
      { _id: id, hostId, 'rateRules.99': { $exists: false }, rateRules: { $not: { $elemMatch: { start: { $lt: end }, end: { $gt: start } } } } },
      { $push: { rateRules: { start, end, nightlyMinor } }, $inc: { revision: 1 } }
    );
    (r.modifiedCount ? applied : skipped).push(r.modifiedCount ? { id, name: names.get(id) } : { id, name: names.get(id), reason: 'Overlaps an existing rule or the 100-rule limit is reached.' });
  }
  return { applied, skipped };
}
module.exports = { parse, apply, MAX_HOMES };
