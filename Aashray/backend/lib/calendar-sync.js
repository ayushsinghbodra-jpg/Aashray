// Applies a parsed iCal day list to a listing. Shared by the manual import form and the scheduler.
const mongoose = require('mongoose');
const Home = require('../models/home');
const { Night } = require('../models/operations');
const { requireThat, today } = require('./domain');
async function applyImport(home, days, start, hostId) {
  await mongoose.connection.transaction(async (session) => {
    requireThat(
      await Home.findOneAndUpdate(
        { _id: home._id, hostId, status: 'published' },
        { $inc: { inventoryRevision: 1 } },
        { session }
      ),
      'Listing unavailable.',
      409
    );
    const conflicts = await Night.exists({ homeId: home._id, day: { $in: days }, source: { $ne: 'ical' } }).session(session);
    requireThat(!conflicts, 'Import overlaps an existing booking or manual block. Review the calendar.', 409);
    await Night.deleteMany({ homeId: home._id, source: 'ical', day: { $gte: start, $nin: days } }, { session });
    if (days.length)
      await Night.bulkWrite(
        days.map((day) => ({
          updateOne: {
            filter: { homeId: home._id, day, source: 'ical' },
            update: { $setOnInsert: { homeId: home._id, day, source: 'ical' } },
            upsert: true,
          },
        })),
        { session }
      );
  });
}
const INTERVAL_MS = 30 * 60000;
const ALERT_AFTER = 3;
// Pure: what to store after a sync attempt.
function outcome(prev, error, now = new Date()) {
  const failures = error ? (prev?.failures || 0) + 1 : 0;
  return {
    failures,
    lastAt: now,
    lastError: error ? String(error.message).slice(0, 200) : null,
    nextAt: new Date(now.getTime() + (error ? Math.min(6 * 3600000, INTERVAL_MS * 2 ** Math.min(failures - 1, 4)) : INTERVAL_MS)),
    alert: Boolean(error) && failures === ALERT_AFTER,
  };
}
// Claims one due listing (lease by pushing icalNextAt forward) and syncs it.
async function syncOne({ now = new Date(), fetchText = (u) => require('./safe-fetch').fetchCalendar(u), apply = applyImport } = {}) {
  const home = await Home.findOneAndUpdate(
    { status: 'published', icalUrl: { $type: 'string' }, $or: [{ 'icalSync.nextAt': null }, { 'icalSync.nextAt': { $lte: now } }] },
    { $set: { 'icalSync.nextAt': new Date(now.getTime() + 10 * 60000) } },
    { sort: { 'icalSync.nextAt': 1 }, returnDocument: 'after' }
  );
  if (!home) return 'idle';
  let error = null;
  try {
    const start = today(home.timezone);
    const days = require('./ical').importedDays(await fetchText(home.icalUrl), start);
    await apply(home, days, start, home.hostId);
  } catch (e) {
    error = e;
  }
  const next = outcome(home.icalSync, error, now);
  await Home.updateOne({ _id: home._id }, { $set: { icalSync: { failures: next.failures, lastAt: next.lastAt, lastError: next.lastError, nextAt: next.nextAt } } });
  if (next.alert)
    await require('../models/community').Notice.create([
      { userId: home.hostId, text: 'Calendar sync for ' + home.houseName + ' keeps failing: ' + next.lastError, path: '/host/pricing/' + home.id },
    ]);
  return error ? 'failed' : 'synced';
}
module.exports = { applyImport, outcome, syncOne, INTERVAL_MS, ALERT_AFTER };
