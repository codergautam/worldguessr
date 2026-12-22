import mongoose from 'mongoose';

const mapSchema = new mongoose.Schema({
  slug: {
    type: String,
    required: true,
    unique: true,
  },
  name: {
    type: String,
    required: true,
    unique: true
  },
  created_at: {
    type: Date,
    default: Date.now,
  },
  lastUpdated: {
    type: Date,
    default: Date.now,
  },
  created_by: {
    type: String,
    required: true
  },
  map_creator_name: {
    type: String,
    required: true
  },
  plays: {
    type: Number,
    default: 0
  },
  hearts: {
    type: Number,
    default: 0
  },
  data: {
    type: Object,
    required: true
  },
  // Cached count of entries in `data`. Set on create/edit; backfilled for
  // legacy docs by scripts/backfillLocationsCnt.js. Read paths trust this
  // unconditionally — run the backfill before deploying the simplified
  // reads, otherwise unmigrated maps will show `undefined` location counts.
  locationsCnt: {
    type: Number,
  },
  // Keys of the locations with no Street View imagery, and when they were last
  // checked. Written by the nightly deadMapLocations job, see
  // serverUtils/deadLocations.js.
  deadLocs: {
    type: [String],
    default: undefined
  },
  panoCheckedAt: {
    type: Date,
  },
  // Fewer than MIN_LOCATIONS still have imagery: hidden from every public list.
  tooFewLocs: {
    type: Boolean,
  },
  description_short: {
    type: String,
    required: true
  },
  description_long: {
    type: String,
    required: false,
    default: ''
  },
  accepted: {
    type: Boolean,
    default: false
  },
  in_review: {
    type: Boolean,
    default: true
  },
  reject_reason: {
    type: String
  },
  resubmittable: {
    type: Boolean,
    default: true
  },
  countryMap: {
    type: String,
    required: false
  },
  official: {
    type: Boolean,
    default: false
  },
  maxDist: {
    type: Number,
    required: true,
    default: 20000
  },
  spotlight: {
    type: Boolean,
    default: false
  },
});

// Performance indexes
// Index for finding maps by creator (used in mapHome, setName, deleteUser)
mapSchema.index({ created_by: 1 });
// Index for finding accepted maps sorted by lastUpdated (recent maps)
mapSchema.index({ accepted: 1, lastUpdated: -1 });
// Index for finding accepted maps sorted by hearts (popular maps)
mapSchema.index({ accepted: 1, hearts: -1 });
// Index for spotlight maps
mapSchema.index({ accepted: 1, spotlight: 1 });

const Map = mongoose.models.Map || mongoose.model('Map', mapSchema);

export default Map;
