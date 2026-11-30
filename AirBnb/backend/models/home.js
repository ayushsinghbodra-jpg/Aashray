const { Schema, model } = require('mongoose');
const schema = new Schema(
  {
    isDemo: Boolean,
    bookingMode: {
      type: String,
      enum: ['instant', 'request'],
      default: 'instant',
    },
    hostId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    houseName: { type: String, required: true, maxlength: 120 },
    location: { type: String, required: true, maxlength: 160 },
    reviewAverage: Number,
    reviewCount: Number,
    reviewSum: Number,
    arrivalMessage: String,
    cohosts: [Schema.Types.ObjectId],
    seasonHint: String,
    nearby: [String],
    description: { type: String, maxlength: 3000 },
    cleaningMinor: Number,
    serviceMinor: Number,
    weekendMinor: Number,
    rateRules: [{ start: String, end: String, nightlyMinor: Number }],
    promoCode: String,
    promoPercent: Number,
    weeklyDiscount: Number,
    monthlyDiscount: Number,
    minStay: Number,
    maxStay: Number,
    cancellationPolicy: {
      type: String,
      enum: ['flexible', 'moderate', 'strict'],
    },
    maxPets: Number,
    propertyType: String,
    category: String,
    hostLanguage: String,
    houseRules: String,
    safetyInfo: String,
    neighbourhood: String,
    checkInTime: String,
    checkOutTime: String,
    amenities: [String],
    bedrooms: Number,
    beds: Number,
    bathrooms: Number,
    point: {
      type: new Schema(
        {
          type: { type: String, enum: ['Point'], required: true },
          coordinates: { type: [Number], required: true },
        },
        { _id: false }
      ),
    },
    capacity: {
      type: Number,
      required: true,
      min: 1,
      max: 50,
      validate: Number.isSafeInteger,
    },
    nightlyMinor: {
      type: Number,
      required: true,
      min: 1,
      max: 999999999,
      validate: Number.isSafeInteger,
    },
    currency: { type: String, enum: ['INR'], required: true },
    timezone: { type: String, required: true },
    status: {
      type: String,
      enum: ['draft', 'published', 'archived', 'suspended'],
      default: 'draft',
    },
    revision: { type: Number, default: 0 },
    inventoryRevision: { type: Number, default: 0 },
    gstState: { type: String, enum: require('../lib/gst').STATES },
    icalUrl: String,
    icalSync: { failures: Number, lastAt: Date, lastError: String, nextAt: Date },
    photos: [
      {
        url: { type: String, required: true },
        public_id: String,
        caption: { type: String, maxlength: 180, default: '' },
      },
    ],
    photo: { url: String, public_id: String },
  },
  { timestamps: true }
);
schema.index({ point: '2dsphere' });
schema.index({ status: 1, nightlyMinor: 1, _id: -1 });
schema.index({ hostId: 1, _id: -1 });
schema.index({ status: 1, _id: -1 });
schema.index({ status: 1, location: 1, _id: -1 });
// The catalogue matches location with an English case-insensitive collation; an index only
// serves those queries when it carries the same collation (checked by scripts/explain.js).
const ci = { locale: 'en', strength: 2 };
schema.index({ status: 1, location: 1, _id: -1 }, { name: 'ci_status_location_id', collation: ci });
schema.index({ status: 1, location: 1, nightlyMinor: 1, _id: -1 }, { name: 'ci_status_location_price_id', collation: ci });
schema.index({ status: 1, location: 1, reviewAverage: -1, _id: -1 }, { name: 'ci_status_location_rating_id', collation: ci });
schema.index({ status: 1, reviewAverage: -1, _id: -1 });
module.exports = model('Home', schema);
