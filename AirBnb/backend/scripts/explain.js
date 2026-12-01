// Prints how MongoDB executes the catalogue's main query shapes. Run against a seeded -load database.
const mongoose = require('mongoose');
const Home = require('../models/home');
const Booking = require('../models/booking');
const col = { locale: 'en', strength: 2 };
const Q = {
  'default catalogue': () => Home.find({ status: 'published' }).sort({ _id: -1 }).limit(21),
  'location (collated)': () => Home.find({ status: 'published', location: 'Goa, India' }).collation(col).sort({ _id: -1 }).limit(21),
  'location + price low': () => Home.find({ status: 'published', location: 'Goa, India', nightlyMinor: { $gte: 200000, $lte: 900000 } }).collation(col).sort({ nightlyMinor: 1, _id: -1 }).limit(21),
  'price sort': () => Home.find({ status: 'published', nightlyMinor: { $lte: 900000 } }).sort({ nightlyMinor: 1, _id: -1 }).limit(21),
  'rating sort': () => Home.find({ status: 'published', reviewAverage: { $gte: 4 } }).sort({ reviewAverage: -1, _id: -1 }).limit(21),
  'location + guests + rating': () => Home.find({ status: 'published', location: 'Jaipur, India', capacity: { $gte: 4 }, reviewAverage: { $gte: 4 } }).collation(col).sort({ reviewAverage: -1, _id: -1 }).limit(21),
  'map bounds': () => Home.find({ status: 'published', point: { $geoWithin: { $box: [[73.7, 15.3], [74.0, 15.7]] } } }).sort({ _id: -1 }).limit(21),
  'host dashboard': () => Home.find({ hostId: new mongoose.Types.ObjectId() }).sort({ _id: -1 }).limit(21),
  'trending lookup (bookings)': () => Booking.find({ homeId: new mongoose.Types.ObjectId(), status: 'confirmed', bookingDate: { $gte: new Date(0) } }),
};
async function main() {
  await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
  const rows = [];
  for (const [name, make] of Object.entries(Q)) {
    const e = await make().explain('executionStats');
    const s = e.executionStats;
    const plan = JSON.stringify(e.queryPlanner.winningPlan);
    const index = (plan.match(/"indexName":"([^"]+)"/) || [])[1] || 'COLLSCAN';
    rows.push({ query: name, index, keys: s.totalKeysExamined, docs: s.totalDocsExamined, returned: s.nReturned, ms: s.executionTimeMillis, sort: plan.includes('"stage":"SORT"') ? 'in-memory' : 'index' });
  }
  console.table(rows);
  if (process.argv[2] === '--json') console.log(JSON.stringify(rows));
  await mongoose.disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
