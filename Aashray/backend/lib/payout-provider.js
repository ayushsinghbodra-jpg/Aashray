// PayoutProvider contract: payout(bank, booking) -> { status, reference }.
//   ledger (default)  records an internal, simulated payout: no money moves
//   fake              in-memory, for tests
// A real provider (for example RazorpayX) would implement the same call. Bank details are decrypted
// only at the moment of a real transfer, never in the ledger or the UI.
const { requireThat } = require('./domain');
const { decrypt } = require('./secrets');
const DAY = 86400000;
// Payout is due 24 hours after local check-in.
function dueAt(booking) {
  const checkIn = booking.checkInDate instanceof Date ? booking.checkInDate : new Date(booking.checkInDate);
  return new Date(checkIn.getTime() + DAY);
}
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
function validateBank(input) {
  const holder = String(input.holder || '').trim();
  const account = String(input.account || '').replace(/\s/g, '');
  const ifsc = String(input.ifsc || '').trim().toUpperCase();
  requireThat(holder.length >= 2 && holder.length <= 80 && /^[\p{L} .'-]+$/u.test(holder), 'Enter the account holder name as on the bank record.');
  requireThat(/^\d{9,18}$/.test(account), 'Account numbers have 9 to 18 digits.');
  requireThat(IFSC.test(ifsc), 'Enter a valid IFSC code, for example HDFC0001234.');
  return { holder, account, ifsc };
}
const mask = (n) => '••••' + String(n).slice(-4);
const fake = { calls: [], async payout(bank, booking) { fake.calls.push([bank.last4, String(booking._id)]); return { status: 'simulated', reference: 'fake-' + fake.calls.length }; } };
const ledger = { async payout(bank, booking) { return { status: 'simulated', reference: 'ledger-' + String(booking._id) }; } };
function provider(name = process.env.PAYOUT_PROVIDER || 'ledger') {
  if (name === 'ledger') return ledger;
  if (name === 'fake') return fake;
  throw Error('Unsupported PAYOUT_PROVIDER: ' + name);
}
// Only a real transfer needs the clear-text account number.
const reveal = (bank, env) => decrypt(bank.accountEnc, String(bank.hostId), env);
module.exports = { dueAt, validateBank, mask, provider, reveal, fake };
