const mongoose = require('mongoose');
const { createHash, randomBytes } = require('node:crypto');
const bcrypt = require('bcryptjs');
const User = require('../models/user');
const Home = require('../models/home');

const catalogue = [
  ['Goa', 'Casa Amarela', 'Mira', 'Cottage', 'Countryside', 3950, 4, 73.82, 15.55, 'A palm-shaded courtyard leads into a yellow cottage with a breakfast table on the veranda.'],
  ['Jaipur', 'Gulabi Courtyard', 'Kabir', 'House', 'City', 4800, 6, 75.82, 26.92, 'Sandstone arches frame a quiet courtyard. Three bedrooms open off a shared sitting room for long evenings together.'],
  ['Munnar', 'Tea Ridge Cabin', 'Leela', 'Cabin', 'Hills', 3250, 2, 77.06, 10.09, 'A timber cabin overlooks the tea slopes. Watch the mist from the deck before breakfast in the small kitchen.'],
  ['Kochi', 'Pepper Verandah', 'Dev', 'Cottage', 'City', 2900, 4, 76.25, 9.96, 'Red roof tiles shade a broad veranda. A writing desk and a breezy living room make space for a slower harbour weekend.'],
  ['Mysuru', 'Champaka Garden House', 'Tara', 'House', 'Countryside', 3650, 4, 76.64, 12.30, 'Open the veranda doors onto a flowering garden. The two bedrooms share a kitchen with room for a long lunch.'],
  ['Puducherry', 'Blue Shutter House', 'Anil', 'House', 'City', 4200, 2, 79.83, 11.93, 'Blue shutters open onto a quiet street. Inside, a shaded reading nook and tiled floors keep afternoons cool.'],
];

function idFor(key) {
  return new mongoose.Types.ObjectId(createHash('sha256').update('aashray-demo-v1/' + key).digest('hex').slice(0, 24));
}

async function seed() {
  const password = await bcrypt.hash(randomBytes(32).toString('hex'), 10);
  for (const [city, name, host, propertyType, category, price, capacity, lng, lat, description] of catalogue) {
    const slug = city.toLowerCase();
    const hostId = idFor('host/' + slug);
    const email = slug + '@aashray.example.invalid';
    const photo = { url: '/design/demo/' + slug + '.webp', caption: name + ' · AI-generated illustration' };
    await mongoose.connection.transaction(async (session) => {
      await User.updateOne({ _id: hostId, email }, { $setOnInsert: {
        firstName: host, lastName: '(demo host)', password, userType: 'host',
        about: 'Fictional Aashray host for the ' + city + ' demo listing.',
      } }, { upsert: true, session });
      await Home.updateOne({ _id: idFor('home/' + slug), hostId, isDemo: true }, { $setOnInsert: {
        houseName: name, location: city, propertyType, category, description, nightlyMinor: price * 100,
        capacity, bedrooms: capacity / 2, beds: capacity / 2, bathrooms: capacity > 4 ? 2 : 1,
        status: 'published', currency: 'INR', timezone: 'Asia/Kolkata', photo, photos: [photo],
        point: { type: 'Point', coordinates: [lng, lat] }, amenities: ['Wi-Fi', 'Kitchen'],
        minStay: 1, maxStay: 30, cancellationPolicy: 'flexible', checkInTime: '15:00', checkOutTime: '11:00',
        createdAt: new Date(), updatedAt: new Date(),
      } }, { upsert: true, session, timestamps: false, runValidators: true });
    });
  }
}
module.exports = { seed, catalogue };
if (require.main === module) {
  require('dotenv').config();
  mongoose.connect(process.env.MONGODB_URI, { autoIndex: false })
    .then(seed).then(() => console.log('Demo catalogue ready: ' + catalogue.length + ' homes.'))
    .catch(err => { console.error('Demo seed failed:', err.name, err.code || ''); process.exitCode = 1; })
    .finally(() => mongoose.disconnect());
}
