const { Schema, model } = require('mongoose');
const schema = new Schema(
  {
    hostId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    houseName: { type: String, required: true, maxlength: 120 },
    location: { type: String, required: true, maxlength: 160 },
    description: { type: String, maxlength: 3000 },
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
    inventoryRevision: {type:Number,default:0},
    photos: [{url:{type:String,required:true}, public_id:String, caption:{type:String,maxlength:180,default:''}}],
    photo: { url: String, public_id: String },
  },
  { timestamps: true }
);
schema.index({ hostId: 1, _id: -1 });
schema.index({ status: 1, _id: -1 });
schema.index({ status: 1, location: 1, _id: -1 });
module.exports = model('Home', schema);
