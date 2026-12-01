const { Schema, model } = require('mongoose');
const oid = Schema.Types.ObjectId;
const thread = new Schema(
  {
    homeId: oid,
    guestId: oid,
    hostId: oid,
    title: String,
    guestRead: oid,
    hostRead: oid,
    guestTyping: Date,
    hostTyping: Date,
  },
  { timestamps: true }
);
thread.index({ homeId: 1, guestId: 1, hostId: 1 }, { unique: true });
const message = new Schema(
  { threadId: oid, author: oid, text: String, image: { url: String, public_id: String } },
  { timestamps: true }
);
message.index({ threadId: 1, _id: -1 });
const notice = new Schema(
  {
    userId: oid,
    text: String,
    path: String,
    read: { type: Boolean, default: false },
    pushedAt: Date,
  },
  { timestamps: true }
);
notice.index({ userId: 1, _id: -1 });
const reminder = new Schema({ bookingId: oid, kind: String, due: Date });
reminder.index({ due: 1 });
const priceWatch = new Schema({ userId: oid, homeId: oid, threshold: Number });
priceWatch.index({ userId: 1, homeId: 1 }, { unique: true });
module.exports = {
  Reminder: model('StayReminder', reminder),
  PriceWatch: model('PriceWatch', priceWatch),
  Thread: model('Conversation', thread),
  Message: model('StayMessage', message),
  Notice: model('Notification', notice),
};
