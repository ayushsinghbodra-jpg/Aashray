const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path'),
  ejs = require('ejs');
const { money, today } = require('../lib/domain');
const home = {
  id: '123',
  _id: '123',
  photo: { url: 'https://res.cloudinary.com/sample' },
  houseName: 'Beach home',
  location: 'Goa',
  capacity: 2,
  nightlyMinor: 12550,
  currency: 'INR',
  timezone: 'Asia/Kolkata',
  status: 'published',
};
const user = { email: 'test@example.test', userType: 'guest' };
const base = {
  discovery: require('../lib/discovery'),
  pageTitle: 'Aashray',
  locale: 'en',
  t: (label) => label,
  currentPage: '',
  money,
  today,
  csrf: 'csrf-test',
  user,
  isLoggedIn: true,
  userType: 'guest',
  errors: [],
  oldInput: {},
  home,
  homes: [home],
  input: {},
  page: 1,
  search: '',
  hasNext: false,
  bookings: [],
  arrivals: [],
  blocks: [],
  error: null,
  result: null,
  title: 'Success',
  message: 'Saved',
  kind: 'forgot',
  action: '/auth/forgot',
};
const render = (name, data = {}) =>
  ejs.renderFile(path.join(__dirname, '../../frontend/views', name + '.ejs'), {
    ...base,
    ...data,
  });
for (const name of [
  'account',
  'terms',
  'message',
  'auth/login',
  'auth/signup',
  'auth/token',
  'store/home-list',
  'store/home-detail',
  'store/favourite-list',
  'store/bookings',
  'store/reserve',
  'host/edit-home',
  'host/host-home-list',
]) {
  test('renders ' + name + ' and protects each POST form', async () => {
    const html = await render(name);
    for (const [form] of html.matchAll(
      /<form\b[^>]*method="post"[^>]*>[\s\S]*?<\/form>/gi
    ))
      assert.match(form, /name="_csrf"/);
    assert.doesNotMatch(html, /\/host\/host-home-list">Host dashboard/);
  });
}
test('quote page shows total, policy and signed confirmation before submit', async () => {
  const html = await render('store/reserve', {
    input: { checkInDate: '2090-03-01', checkOutDate: '2090-03-03' },
    result: {
      days: ['a', 'b'],
      guests: 1,
      snapshot: { totalMinor: 25100, policy: 'Cancel before check-in.' },
    },
    requestKey: 'key',
    signature: 'signed',
  });
  assert.match(html, /251\.00/);
  assert.match(html, /Cancel before check-in/);
  assert.match(html, /value="signed"/);
});

test('changed quote takes guests back to this listing to select dates', async () => {
  const html = await render('store/reserve', {
    error: 'Your quote changed.',
    input: { checkInDate: '2090-03-01', checkOutDate: '2090-03-03' },
  });
  assert.match(html, /action="\/book\/123"/);
  assert.match(html, /value="2090-03-01"/);
  assert.doesNotMatch(html, /Confirm reservation/);
});
test('booking history offers cancellation only while the policy permits it', async () => {
  const booking = {
    id: '123',
    status: 'confirmed',
    checkInDate: new Date('2090-01-01'),
    checkOutDate: new Date('2090-01-03'),
    numberOfGuests: 1,
    snapshot: {
      houseName: 'Palm House',
      location: 'Goa',
      timezone: 'Asia/Kolkata',
      currency: 'INR',
      totalMinor: 90000,
      policy: 'Cancel before check-in',
      cancelBeforeDay: '2090-01-01',
    },
  };
  const renderBookings = () =>
    render('store/bookings', { bookings: [booking] });
  const eligible = await renderBookings();
  assert.ok(eligible.includes("Cancel this reservation") && eligible.indexOf("Cancel this reservation") < eligible.indexOf("Download PDF receipt"));
  booking.snapshot.cancelBeforeDay = '2000-01-01';
  const closed = await renderBookings();
  assert.doesNotMatch(closed, /Cancel this reservation/);
  assert.match(closed, /cancellation window closed on 2000-01-01/);
});

test('demo booking displays the payment meme only while confirmed', async () => {
  const booking = {
    id: 'demo', status: 'confirmed', checkInDate: new Date('2090-01-01'),
    checkOutDate: new Date('2090-01-03'), numberOfGuests: 1,
    snapshot: { ...home, isDemo: true, totalMinor: 10000, cancelBeforeDay: '2090-01-01' },
  };
  const page = () => render('store/bookings', { bookings: [booking] });
  assert.match(await page(), /honey-wallet.jpg/);
  assert.match(await page(), /for testing only/);
  booking.status = 'cancelled';
  assert.doesNotMatch(await page(), /honey-wallet.jpg/);
  booking.status = 'confirmed';
  booking.snapshot.isDemo = false;
  assert.doesNotMatch(await page(), /honey-wallet.jpg/);
});

test('demo checkout explains the free booking before confirmation', async () => {
  const html = await render('store/reserve', {
    home: { ...home, isDemo: true }, input: { checkInDate: '2090-03-01', checkOutDate: '2090-03-03' },
    result: { days: ['a', 'b'], guests: 1, snapshot: { totalMinor: 25100, policy: 'Demo reservation only.' } },
    requestKey: 'demo', signature: 'signed',
  });
  assert.match(html, /Confirm free demo booking/);
  assert.match(html, /honey-wallet.jpg/);
  assert.match(html, /for testing only/);
  assert.doesNotMatch(html, /Apply available test gift balance|View payment QR/);
});
