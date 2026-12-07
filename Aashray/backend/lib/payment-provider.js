// PaymentProvider interface. Callers ask this module, never a gateway directly.
//   mode()      -> 'reservation' | 'razorpay_test' | 'fake'
//   enabled()   -> true when a gateway collects money (hold + redirect flow)
//   checkout(b) -> URL the guest is redirected to
// 'reservation' (default) collects nothing; 'razorpay_test' delegates to the
// dormant Razorpay adapter; 'fake' is an in-memory provider for tests.
const MODES = new Set(['reservation', 'razorpay_test', 'fake']);
function mode() {
  const raw = (process.env.PAYMENT_MODE || process.env.STAYS_PAYMENTS || 'reservation')
    .trim()
    .replaceAll('-', '_');
  return MODES.has(raw) ? raw : 'reservation';
}
const fake = {
  calls: [],
  async checkout(booking) {
    fake.calls.push(String(booking._id ?? booking.id));
    return '/bookings/' + (booking.id ?? booking._id);
  },
  reset() {
    fake.calls.length = 0;
  },
};
function enabled() {
  return mode() === 'razorpay_test' || mode() === 'fake';
}
async function checkout(booking) {
  if (mode() === 'razorpay_test') return require('./payments').checkout(booking);
  if (mode() === 'fake') return fake.checkout(booking);
  const { Problem } = require('./domain');
  throw new Problem(409, 'Online payment is off. Arrange payment with the host.');
}
module.exports = { mode, enabled, checkout, fake, demoNotice: 'Demo mode: no real money moves.' };
