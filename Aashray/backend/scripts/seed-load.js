// Bulk fixture for load tests and explain() checks. Never run against a real database:
// it refuses anything but a database whose name ends in "-load".
const mongoose = require('mongoose');
const crypto = require('node:crypto');
const Home = require('../models/home');
const { Night } = require('../models/operations');
const CITIES = [
  ['Goa', 15.49, 73.83], ['Jaipur', 26.91, 75.79], ['Munnar', 10.09, 77.06], ['Kochi', 9.93, 76.27],
  ['Mysuru', 12.3, 76.64], ['Puducherry', 11.93, 79.83], ['Mumbai', 19.07, 72.88], ['Delhi', 28.61, 77.21],
  ['Bengaluru', 12.97, 77.59], ['Chennai', 13.08, 80.27], ['Udaipur', 24.58, 73.68], ['Manali', 32.24, 77.19],
  ['Rishikesh', 30.09, 78.27], ['Ooty', 11.41, 76.69], ['Hampi', 15.33, 76.46], ['Varanasi', 25.32, 83.0],
];
const TYPES = ['Cottage', 'Villa', 'Apartment', 'Cabin', 'Bungalow'];
const rnd = (n) => crypto.randomInt(n);
async function main() {
  const uri = process.env.MONGODB_URI;
  if (!/-load(\?|$|\/)/.test(uri.split('/').slice(3).join('/').split('?')[0] + '?')) throw Error('Refusing: database name must end in -load');
  const total = Number(process.argv[2] || 20000);
  await mongoose.connect(uri, { autoIndex: false });
  await Home.deleteMany({}); await Night.deleteMany({});
  const host = new mongoose.Types.ObjectId();
  const docs = [];
  for (let i = 0; i < total; i++) {
    const [city, lat, lng] = CITIES[rnd(CITIES.length)];
    const reviews = rnd(200);
    docs.push({
      hostId: host, houseName: city + ' ' + TYPES[rnd(5)] + ' ' + i, location: city + ', India',
      description: 'Fixture listing ' + i, capacity: 1 + rnd(10), nightlyMinor: (800 + rnd(20000)) * 100,
      currency: 'INR', timezone: 'Asia/Kolkata', status: rnd(20) === 0 ? 'draft' : 'published',
      propertyType: TYPES[rnd(5)], category: ['Beach', 'Hills', 'City', 'Heritage'][rnd(4)],
      bedrooms: 1 + rnd(5), beds: 1 + rnd(8), bathrooms: 1 + rnd(4), amenities: ['Wifi', 'Kitchen', 'Parking', 'Pool'].filter(() => rnd(2)),
      cancellationPolicy: ['flexible', 'moderate', 'strict'][rnd(3)], bookingMode: rnd(3) ? 'instant' : 'request',
      reviewCount: reviews, reviewAverage: reviews ? 3 + rnd(21) / 10 : undefined,
      point: { type: 'Point', coordinates: [lng + (rnd(1000) - 500) / 5000, lat + (rnd(1000) - 500) / 5000] },
      photos: [{ url: 'https://res.cloudinary.com/demo/image/upload/sample.jpg', caption: '' }],
      photo: { url: 'https://res.cloudinary.com/demo/image/upload/sample.jpg' },
    });
  }
  for (let i = 0; i < docs.length; i += 2000) await Home.insertMany(docs.slice(i, i + 2000), { ordered: false, lean: true });
  const ids = (await Home.find({ status: 'published' }).select('_id').limit(4000).lean()).map((h) => h._id);
  const nights = [];
  for (const id of ids) {
    const days = new Set();
    while (days.size < 6) days.add(new Date(Date.now() + (3 + rnd(60)) * 86400000).toISOString().slice(0, 10));
    for (const day of days) nights.push({ homeId: id, day, source: 'fixture' });
  }
  await Night.insertMany(nights, { ordered: false });
  console.log('seeded', total, 'homes,', nights.length, 'nights');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(e.message); process.exit(1); });
