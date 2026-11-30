// Real dependencies for the WebSocket layer (kept out of realtime.js so it stays testable).
const { Thread, Message } = require('../models/community');
const User = require('../models/user');
const { hub } = require('./realtime');
const bus = require('./bus');
const members = (id) => ({ $or: [{ guestId: id }, { hostId: id }] });
const sideOf = (thread, user) => (String(thread.hostId) === String(user._id) ? 'host' : 'guest');
async function mine(user, threadId) {
  return Thread.findOne({ _id: threadId, ...members(user._id) });
}
// Called after a message transaction commits (REST form post stays the write path).
async function announceMessage(thread) {
  const latest = await Message.findOne({ threadId: thread._id }).sort({ _id: -1 }).select('_id');
  bus.publish(String(thread._id), { latest: latest?.id, typing: false });
}
function deps({ store, secret, origin }) {
  return {
    store,
    secret,
    origin,
    async loadUser(session) {
      if (!session.userId) return null;
      const user = await User.findById(session.userId);
      return user && !user.disabledAt && user.version === session.version ? user : null;
    },
    async canJoin(user, threadId) {
      return Boolean(await mine(user, threadId));
    },
    async onTyping(user, threadId, ws) {
      const thread = await mine(user, threadId);
      if (!thread) return;
      await Thread.updateOne(
        { _id: thread._id },
        { $set: { [sideOf(thread, user) + 'Typing']: new Date(Date.now() + 6000) } }
      );
      bus.publish(threadId, { typing: true }, ws);
    },
    async onRead(user, threadId, messageId, ws) {
      const thread = await mine(user, threadId);
      if (!thread) return;
      const key = sideOf(thread, user) + 'Read';
      const done = await Thread.updateOne(
        { _id: thread._id, $or: [{ [key]: null }, { [key]: { $lt: messageId } }] },
        { $set: { [key]: messageId } }
      );
      if (done.modifiedCount) {
        bus.publish(threadId, { read: messageId }, ws);
      }
    },
  };
}
module.exports = { deps, announceMessage };
