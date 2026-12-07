// Help center content. Plain data so it can be reviewed and translated in one place.
const topics = [
  { id: 'booking', title: 'Booking and payment', items: [
    { q: 'How do I book a home?', a: 'Search by town and dates, open a listing, review the price breakdown and confirm. You need a verified email address.' },
    { q: 'Do I pay online?', a: 'Not in this deployment. Reservations are confirmed without an online charge and you arrange payment with the host. Demo homes never charge anything.' },
    { q: 'Why was my booking flagged for review?', a: 'Some bookings are checked automatically for unusual patterns. This does not cancel your stay, and a person reviews it.' },
  ] },
  { id: 'changes', title: 'Changing or cancelling a trip', items: [
    { q: 'How do I change my dates?', a: 'Open the trip under My bookings and choose Change dates. You review the new price before replacing the old reservation.' },
    { q: 'What is the cancellation deadline?', a: 'It is printed on your receipt in the listing’s local time and depends on the host’s policy: flexible, moderate or strict.' },
  ] },
  { id: 'hosting', title: 'Hosting', items: [
    { q: 'How do I publish a listing?', a: 'Create a listing, add at least one photo, then publish. Hosts may need identity verification, depending on the site settings.' },
    { q: 'Can I price different seasons?', a: 'Yes. Open Pricing for a listing, or use Bulk pricing to apply one rate to several listings at once.' },
    { q: 'When do I get paid?', a: 'Payouts are simulated in this deployment: they appear in Earnings, scheduled 24 hours after check-in, and no bank transfer is made.' },
  ] },
  { id: 'safety', title: 'Safety and disputes', items: [
    { q: 'Something went wrong during a stay. What now?', a: 'Message your host first. If it is not resolved, open a dispute from your reservation. Both sides can add evidence and an operator records a decision.' },
    { q: 'How do I report a message, review or listing?', a: 'Use Contact support on your Account page and include the reservation or listing reference.' },
  ] },
  { id: 'account', title: 'Account and privacy', items: [
    { q: 'Can I download or delete my data?', a: 'Yes. Settings has an account export and a deletion option. Receipts and support history are retained as described there.' },
    { q: 'What is device recognition?', a: 'An optional setting that stores a random browser identifier so unusual bookings can be reviewed. Turning it off deletes the identifiers.' },
  ] },
];
const find = (needle) => {
  const n = String(needle || '').toLowerCase().trim();
  if (n.length < 2) return topics;
  return topics.map((t) => ({ ...t, items: t.items.filter((i) => (i.q + ' ' + i.a).toLowerCase().includes(n)) })).filter((t) => t.items.length);
};
module.exports = { topics, find };
