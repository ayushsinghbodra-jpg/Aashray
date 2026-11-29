const Booking = require('../models/booking');

async function hostRecognition(hostId, now = new Date()) {
  const since = new Date(now.getTime() - 365 * 86400000);
  const [stats] = await Booking.aggregate([
    {
      $match: {
        hostId,
        status: 'completed',
        checkOutDate: { $gte: since, $lte: now },
      },
    },
    {
      $project: {
        rating: {
          $cond: [
            { $eq: ['$reviewsVisible', true] },
            {
              $avg: [
                '$guestReview.cleanliness',
                '$guestReview.accuracy',
                '$guestReview.communication',
                '$guestReview.value',
              ],
            },
            null,
          ],
        },
      },
    },
    {
      $group: {
        _id: null,
        stays: { $sum: 1 },
        reviews: { $sum: { $cond: [{ $ne: ['$rating', null] }, 1, 0] } },
        rating: { $avg: '$rating' },
      },
    },
  ]);
  return stats && stats.stays >= 10 && stats.reviews >= 5 && stats.rating >= 4.8
    ? stats
    : null;
}
module.exports = { hostRecognition };
