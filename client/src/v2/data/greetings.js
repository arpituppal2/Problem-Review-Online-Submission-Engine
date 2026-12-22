import { EARLY_CORPUS } from './greetingCorpusEarly.js';
import { LATE_CORPUS } from './greetingCorpusLate.js';

/*
  Greeting data — 700 entries: 100 per time bucket plus 100 wildcards.

  The corpora are stored as ordered text lines; ids and day tags are attached
  here so every consumer sees the same shape: { id, bucket, days, text }.
  Ids follow "<bucket>-NNN" with a 1-based index, which is also the published
  order of the dataset.
*/

export const GREETING_BUCKETS = [
  'predawn',
  'early',
  'late_am',
  'afternoon',
  'evening',
  'night',
];

export const WILDCARD_BUCKET = 'wildcard';

/* Day-restricted lines sit at 91–96 in each time bucket: Monday, Friday,
   Saturday, Sunday, weekdays, weekends. Everything else is "any". */
const BUCKET_DAY_OVERRIDES = {
  predawn: { 91: 'mon', 92: 'fri', 93: 'sat', 94: 'sun', 95: 'weekday', 96: 'weekend' },
  early: { 91: 'mon', 92: 'fri', 93: 'sat', 94: 'sun', 95: 'weekday', 96: 'weekend' },
  late_am: { 91: 'mon', 92: 'fri', 93: 'sat', 94: 'sun', 95: 'weekday', 96: 'weekend' },
  afternoon: { 91: 'mon', 92: 'fri', 93: 'sat', 94: 'sun', 95: 'weekday', 96: 'weekend' },
  evening: { 91: 'mon', 92: 'fri', 93: 'sat', 94: 'sun', 95: 'weekday', 96: 'weekend' },
  night: { 91: 'mon', 92: 'fri', 93: 'sat', 94: 'sun', 95: 'weekday', 96: 'weekend' },
};

/* Wildcards carry their own day spread: Monday through Sunday, then weekdays
   and weekends. 100 stays any-hour, any-day. */
const WILDCARD_DAY_OVERRIDES = {
  91: 'mon',
  92: 'tue',
  93: 'wed',
  94: 'thu',
  95: 'fri',
  96: 'sat',
  97: 'sun',
  98: 'weekday',
  99: 'weekend',
};

const CORPORA = { ...EARLY_CORPUS, ...LATE_CORPUS };

const ID_PREFIX = {
  predawn: 'predawn',
  early: 'early',
  late_am: 'late_am',
  afternoon: 'afternoon',
  evening: 'evening',
  night: 'night',
  wildcard: 'wildcard',
};

export const GREETINGS = Object.entries(CORPORA).flatMap(([bucket, lines]) =>
  lines.map((text, index) => {
    const number = index + 1;
    const overrides = bucket === WILDCARD_BUCKET ? WILDCARD_DAY_OVERRIDES : BUCKET_DAY_OVERRIDES[bucket];
    return {
      id: `${ID_PREFIX[bucket]}-${String(number).padStart(3, '0')}`,
      bucket,
      days: overrides?.[number] || 'any',
      text,
    };
  }),
);

export const GREETINGS_BY_ID = new Map(GREETINGS.map((entry) => [entry.id, entry]));

export function greetingsForBucket(bucket) {
  return GREETINGS.filter((entry) => entry.bucket === bucket);
}
