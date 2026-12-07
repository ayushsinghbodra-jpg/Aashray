// Support ticket helpers. A ticket is a Report; staff replies make it "answered", a user reply reopens it.
const hours = (env = process.env) => Math.max(1, Number(env.STAYS_SUPPORT_SLA_HOURS) || 48);
// Open and unanswered for longer than the target response time.
function overdue(report, now = new Date(), env = process.env) {
  if (report.status !== 'open' || report.firstResponseAt) return false;
  const created = report.createdAt || report._id.getTimestamp();
  return now.getTime() - created.getTime() > hours(env) * 3600000;
}
function respondedIn(report) {
  if (!report.firstResponseAt) return null;
  const created = report.createdAt || report._id.getTimestamp();
  return Math.max(0, Math.round((report.firstResponseAt - created) / 3600000));
}
const STATUS_LABEL = { open: 'Waiting for support', answered: 'Support replied', resolved: 'Resolved' };
module.exports = { hours, overdue, respondedIn, STATUS_LABEL };
