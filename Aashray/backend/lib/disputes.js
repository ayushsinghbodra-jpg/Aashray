// Dispute state machine: open -> evidence -> decided. Money is not moved here;
// a decision is recorded and an operator applies any refund via /admin.
const { requireThat } = require('./domain');
const transitions = { open: ['evidence', 'decided'], evidence: ['evidence', 'decided'], decided: [] };
const OUTCOMES = ['guest', 'host', 'split'];
const canMove = (from, to) => (transitions[from] || []).includes(to);
function assertMove(from, to) {
  requireThat(canMove(from, to), 'This dispute is ' + from + ' and cannot move to ' + to + '.', 409);
}
const role = (booking, userId) =>
  String(booking.userId) === String(userId) ? 'guest' : String(booking.hostId) === String(userId) ? 'host' : null;
module.exports = { transitions, OUTCOMES, canMove, assertMove, role };
