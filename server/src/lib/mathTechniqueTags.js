// Canonical hidden technique tags for math contest problems.
//
// Public problem topics stay broad (Algebra, Geometry, Combinatorics, Number
// Theory). Hidden tags name the formulas, theorems and methods a solver needs
// (Vieta's Formulas, Lifting the Exponent, Power of a Point, ...). They are
// stored on Problem.hiddenTags and ExternalProblem.techniqueTags, returned only
// to Scout tools, and never serialized to the public problem API.

export const TECHNIQUE_TAXONOMY = Object.freeze({
  Geometry: Object.freeze([
    'Pythagorean Theorem and Converse',
    'Triangle Area Formulas',
    "Heron's Formula",
    'Similarity and Ratio Arguments',
    'Congruence Criteria',
    'Trigonometric Definitions and Identities',
    'Law of Sines',
    'Law of Cosines',
    'Angle Bisector Theorem',
    'Medians, Centroid, and Median Length Formulas',
    "Ceva's Theorem",
    "Menelaus's Theorem",
    "Stewart's Theorem",
    'Inscribed Angle Theorem',
    'Central Angle Theorem',
    'Tangent-Radius Perpendicularity',
    'Power of a Point',
    'Cyclic Quadrilaterals',
    "Ptolemy's Theorem",
    'Circle Chord, Arc, and Segment Relations',
    'Tangent and Secant Properties',
    'Inradius and Circumradius Formulas',
    '3D Geometry Formulas',
    'Coordinate Geometry',
    'Shoelace Formula',
    "Pick's Theorem",
  ]),
  'Combinatorics and Probability': Object.freeze([
    'Fundamental Counting Principle',
    'Permutations and Combinations',
    "Pascal's Triangle and Identity",
    'Binomial Coefficient Identities',
    'Stars and Bars',
    'Pigeonhole Principle',
    'Basic Probability Definitions',
    'Conditional Probability',
    'Linearity of Expectation',
    'Recursion',
    'Inclusion-Exclusion',
    'Generating Functions',
    "Burnside's Lemma",
    'Double Counting',
    'Bijections',
    'Graph-Theoretic Counting',
    'Invariants and Monovariants',
    'Extremal Principle',
    'Complementary Counting',
    'Constructive Counting and Casework',
  ]),
  'Number Theory': Object.freeze([
    'Divisibility Rules',
    'Prime Factorization',
    'GCD and LCM',
    'Euclidean Algorithm',
    'Modular Arithmetic',
    'Chinese Remainder Theorem',
    "Fermat's Little Theorem",
    "Euler's Theorem and Totient Function",
    "Wilson's Theorem",
    'Frobenius Coin Problem',
    "Legendre's Formula",
    'Divisor-Count Function',
    'Divisor-Sum Function',
    'Order of an Element Modulo n',
    'Units-Digit and Remainder Cycles',
    'Parity Arguments',
    'Modular Invariants',
    'Lifting the Exponent (LTE)',
    'Valuations and p-adic Intuition',
  ]),
  Algebra: Object.freeze([
    'Expanding and Factoring',
    'Quadratic Formula and Discriminant',
    "Vieta's Formulas",
    'Polynomial Remainder and Factor Theorem',
    'Rational Root Theorem',
    'Systems of Equations',
    'Arithmetic and Geometric Sequences',
    'Telescoping Sums',
    'Binomial Theorem',
    'Logarithm and Exponent Rules',
    'AM-GM Inequality',
    'Cauchy-Schwarz Inequality',
    "Jensen's Inequality",
    'Rearrangement Inequality',
    'Convexity and Tangent Line Arguments',
    "De Moivre's Theorem and Roots of Unity",
    'Substitution and Reparameterization',
    'Symmetric and Antisymmetric Expressions',
    'Completing the Square in Multiple Variables',
    'Algebraic Manipulation',
  ]),
});

export const TECHNIQUE_CATEGORIES = Object.freeze(Object.keys(TECHNIQUE_TAXONOMY));
export const TECHNIQUE_TAGS = Object.freeze(
  Object.values(TECHNIQUE_TAXONOMY).flat()
);

const normalizeKey = (value) =>
  String(value ?? '')
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// Broad public topics are not hidden technique tags. They are filtered out so
// a model or import cannot turn "Algebra" into a hidden formula tag.
const PUBLIC_TOPIC_KEYS = new Set([
  'algebra',
  'geometry',
  'combinatorics',
  'combinatoric',
  'number theory',
  'probability',
  'proof',
  'puzzle',
  'other',
]);

const CANONICAL_BY_KEY = new Map(
  TECHNIQUE_TAGS.map((tag) => [normalizeKey(tag), tag])
);

// Common names, abbreviations and spelling variants. Keys are normalized with
// normalizeKey before lookup.
const ALIASES = {
  // Geometry
  'pythagorean theorem': 'Pythagorean Theorem and Converse',
  pythagoras: 'Pythagorean Theorem and Converse',
  'pythagorean converse': 'Pythagorean Theorem and Converse',
  'triangle area': 'Triangle Area Formulas',
  'area of a triangle': 'Triangle Area Formulas',
  heron: "Heron's Formula",
  'herons formula': "Heron's Formula",
  similarity: 'Similarity and Ratio Arguments',
  'similar triangles': 'Similarity and Ratio Arguments',
  'aa similarity': 'Similarity and Ratio Arguments',
  'sas similarity': 'Similarity and Ratio Arguments',
  'sss similarity': 'Similarity and Ratio Arguments',
  congruence: 'Congruence Criteria',
  'congruent triangles': 'Congruence Criteria',
  'sss congruence': 'Congruence Criteria',
  'sas congruence': 'Congruence Criteria',
  'asa congruence': 'Congruence Criteria',
  'aas congruence': 'Congruence Criteria',
  'hl congruence': 'Congruence Criteria',
  trigonometry: 'Trigonometric Definitions and Identities',
  'trig identities': 'Trigonometric Definitions and Identities',
  'sin cos tan': 'Trigonometric Definitions and Identities',
  'sine rule': 'Law of Sines',
  'cosine rule': 'Law of Cosines',
  'angle bisector': 'Angle Bisector Theorem',
  median: 'Medians, Centroid, and Median Length Formulas',
  medians: 'Medians, Centroid, and Median Length Formulas',
  centroid: 'Medians, Centroid, and Median Length Formulas',
  'median length': 'Medians, Centroid, and Median Length Formulas',
  ceva: "Ceva's Theorem",
  menelaus: "Menelaus's Theorem",
  stewart: "Stewart's Theorem",
  'inscribed angle': 'Inscribed Angle Theorem',
  'central angle': 'Central Angle Theorem',
  'tangent radius perpendicularity': 'Tangent-Radius Perpendicularity',
  'power of point': 'Power of a Point',
  'cyclic quadrilateral': 'Cyclic Quadrilaterals',
  'cyclic quad': 'Cyclic Quadrilaterals',
  ptolemy: "Ptolemy's Theorem",
  'circle chord arc segment': 'Circle Chord, Arc, and Segment Relations',
  'chord arc segment': 'Circle Chord, Arc, and Segment Relations',
  'tangent secant': 'Tangent and Secant Properties',
  'tangent and secant': 'Tangent and Secant Properties',
  inradius: 'Inradius and Circumradius Formulas',
  circumradius: 'Inradius and Circumradius Formulas',
  incircle: 'Inradius and Circumradius Formulas',
  circumcircle: 'Inradius and Circumradius Formulas',
  '3d geometry': '3D Geometry Formulas',
  'solid geometry': '3D Geometry Formulas',
  'coordinate geometry': 'Coordinate Geometry',
  'analytic geometry': 'Coordinate Geometry',
  shoelace: 'Shoelace Formula',
  'pick theorem': "Pick's Theorem",
  'picks theorem': "Pick's Theorem",

  // Combinatorics and probability
  'counting principle': 'Fundamental Counting Principle',
  'multiplication principle': 'Fundamental Counting Principle',
  'product rule': 'Fundamental Counting Principle',
  permutations: 'Permutations and Combinations',
  combinations: 'Permutations and Combinations',
  'permutations and combinations': 'Permutations and Combinations',
  ncr: 'Permutations and Combinations',
  pascal: "Pascal's Triangle and Identity",
  'pascals triangle': "Pascal's Triangle and Identity",
  'pascal identity': "Pascal's Triangle and Identity",
  'binomial identity': 'Binomial Coefficient Identities',
  'binomial coefficient': 'Binomial Coefficient Identities',
  vandermonde: 'Binomial Coefficient Identities',
  'stars and bars': 'Stars and Bars',
  'balls and urns': 'Stars and Bars',
  pigeonhole: 'Pigeonhole Principle',
  'pigeonhole principle': 'Pigeonhole Principle',
  'basic probability': 'Basic Probability Definitions',
  'probability definitions': 'Basic Probability Definitions',
  'conditional probability': 'Conditional Probability',
  'linearity of expectation': 'Linearity of Expectation',
  'indicator variables': 'Linearity of Expectation',
  'expected value': 'Linearity of Expectation',
  recursion: 'Recursion',
  recurrence: 'Recursion',
  'inclusion exclusion': 'Inclusion-Exclusion',
  pie: 'Inclusion-Exclusion',
  'generating function': 'Generating Functions',
  'generating functions': 'Generating Functions',
  burnside: "Burnside's Lemma",
  'double counting': 'Double Counting',
  bijection: 'Bijections',
  bijections: 'Bijections',
  'graph counting': 'Graph-Theoretic Counting',
  'graph theoretic counting': 'Graph-Theoretic Counting',
  invariant: 'Invariants and Monovariants',
  monovariant: 'Invariants and Monovariants',
  'invariants and monovariants': 'Invariants and Monovariants',
  extremal: 'Extremal Principle',
  'extremal principle': 'Extremal Principle',
  'complementary counting': 'Complementary Counting',
  'constructive counting': 'Constructive Counting and Casework',
  casework: 'Constructive Counting and Casework',

  // Number theory
  divisibility: 'Divisibility Rules',
  'divisibility rules': 'Divisibility Rules',
  'prime factorization': 'Prime Factorization',
  'fundamental theorem of arithmetic': 'Prime Factorization',
  gcd: 'GCD and LCM',
  lcm: 'GCD and LCM',
  'gcd and lcm': 'GCD and LCM',
  'euclidean algorithm': 'Euclidean Algorithm',
  'extended euclidean algorithm': 'Euclidean Algorithm',
  'modular arithmetic': 'Modular Arithmetic',
  congruences: 'Modular Arithmetic',
  crt: 'Chinese Remainder Theorem',
  'chinese remainder': 'Chinese Remainder Theorem',
  'chinese remainder theorem': 'Chinese Remainder Theorem',
  flt: "Fermat's Little Theorem",
  'fermat little theorem': "Fermat's Little Theorem",
  'fermats little theorem': "Fermat's Little Theorem",
  'euler theorem': "Euler's Theorem and Totient Function",
  totient: "Euler's Theorem and Totient Function",
  'eulers totient': "Euler's Theorem and Totient Function",
  'euler phi': "Euler's Theorem and Totient Function",
  wilson: "Wilson's Theorem",
  'wilsons theorem': "Wilson's Theorem",
  'chicken mcnugget': 'Frobenius Coin Problem',
  'chicken mcnugget theorem': 'Frobenius Coin Problem',
  frobenius: 'Frobenius Coin Problem',
  'frobenius coin problem': 'Frobenius Coin Problem',
  legendre: "Legendre's Formula",
  'legendres formula': "Legendre's Formula",
  'divisor count': 'Divisor-Count Function',
  'divisor count function': 'Divisor-Count Function',
  'number of divisors': 'Divisor-Count Function',
  'divisor sum': 'Divisor-Sum Function',
  'divisor sum function': 'Divisor-Sum Function',
  'sum of divisors': 'Divisor-Sum Function',
  'order modulo': 'Order of an Element Modulo n',
  'multiplicative order': 'Order of an Element Modulo n',
  'order of an element modulo n': 'Order of an Element Modulo n',
  'units digit': 'Units-Digit and Remainder Cycles',
  'last digit': 'Units-Digit and Remainder Cycles',
  'remainder cycles': 'Units-Digit and Remainder Cycles',
  parity: 'Parity Arguments',
  'parity arguments': 'Parity Arguments',
  'modular invariant': 'Modular Invariants',
  lte: 'Lifting the Exponent (LTE)',
  'lifting the exponent': 'Lifting the Exponent (LTE)',
  'lifting the exponent lte': 'Lifting the Exponent (LTE)',
  valuation: 'Valuations and p-adic Intuition',
  valuations: 'Valuations and p-adic Intuition',
  'p adic': 'Valuations and p-adic Intuition',
  'p-adic': 'Valuations and p-adic Intuition',

  // Algebra
  factoring: 'Expanding and Factoring',
  expanding: 'Expanding and Factoring',
  'expanding and factoring': 'Expanding and Factoring',
  'difference of squares': 'Expanding and Factoring',
  'sum of cubes': 'Expanding and Factoring',
  'quadratic formula': 'Quadratic Formula and Discriminant',
  discriminant: 'Quadratic Formula and Discriminant',
  vieta: "Vieta's Formulas",
  vietas: "Vieta's Formulas",
  'vietas formulas': "Vieta's Formulas",
  'vieta formulas': "Vieta's Formulas",
  'remainder theorem': 'Polynomial Remainder and Factor Theorem',
  'factor theorem': 'Polynomial Remainder and Factor Theorem',
  'polynomial remainder theorem': 'Polynomial Remainder and Factor Theorem',
  'rational root theorem': 'Rational Root Theorem',
  'systems of equations': 'Systems of Equations',
  'system of equations': 'Systems of Equations',
  sequences: 'Arithmetic and Geometric Sequences',
  series: 'Arithmetic and Geometric Sequences',
  'arithmetic sequence': 'Arithmetic and Geometric Sequences',
  'geometric sequence': 'Arithmetic and Geometric Sequences',
  'arithmetic and geometric sequences': 'Arithmetic and Geometric Sequences',
  telescoping: 'Telescoping Sums',
  'telescoping sums': 'Telescoping Sums',
  'binomial theorem': 'Binomial Theorem',
  logarithms: 'Logarithm and Exponent Rules',
  logarithm: 'Logarithm and Exponent Rules',
  'exponent rules': 'Logarithm and Exponent Rules',
  'logarithm and exponent rules': 'Logarithm and Exponent Rules',
  'am gm': 'AM-GM Inequality',
  'am-gm': 'AM-GM Inequality',
  'amgm': 'AM-GM Inequality',
  'am gm inequality': 'AM-GM Inequality',
  'cauchy schwarz': 'Cauchy-Schwarz Inequality',
  'cauchy-schwarz': 'Cauchy-Schwarz Inequality',
  'cauchy schwarz inequality': 'Cauchy-Schwarz Inequality',
  jensen: "Jensen's Inequality",
  'jensens inequality': "Jensen's Inequality",
  rearrangement: 'Rearrangement Inequality',
  'rearrangement inequality': 'Rearrangement Inequality',
  convexity: 'Convexity and Tangent Line Arguments',
  'tangent line argument': 'Convexity and Tangent Line Arguments',
  'de moivre': "De Moivre's Theorem and Roots of Unity",
  'de moivres theorem': "De Moivre's Theorem and Roots of Unity",
  'roots of unity': "De Moivre's Theorem and Roots of Unity",
  substitution: 'Substitution and Reparameterization',
  reparameterization: 'Substitution and Reparameterization',
  'change of variables': 'Substitution and Reparameterization',
  symmetric: 'Symmetric and Antisymmetric Expressions',
  antisymmetric: 'Symmetric and Antisymmetric Expressions',
  'symmetric expressions': 'Symmetric and Antisymmetric Expressions',
  'completing the square': 'Completing the Square in Multiple Variables',
  'algebraic manipulation': 'Algebraic Manipulation',
};

const ALIAS_BY_KEY = new Map(
  Object.entries(ALIASES).map(([key, tag]) => [normalizeKey(key), tag])
);

/** Return the canonical taxonomy label for a known tag, or the cleaned input. */
export function normalizeTechniqueTag(value) {
  const cleaned = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  const key = normalizeKey(cleaned);
  if (PUBLIC_TOPIC_KEYS.has(key)) return '';
  return CANONICAL_BY_KEY.get(key) || ALIAS_BY_KEY.get(key) || cleaned.slice(0, 80);
}

/** Normalize an array or comma-separated string of tags, dedupe and cap. */
export function normalizeHiddenTags(input, { limit = 30 } = {}) {
  const list = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(',')
      : [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const tag = normalizeTechniqueTag(raw);
    if (!tag) continue;
    const key = normalizeKey(tag);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= limit) break;
  }
  return out;
}

const INFERENCE_PATTERNS = [
  // Geometry
  ['Pythagorean Theorem and Converse', /pythagor|hypotenuse/i],
  ["Heron's Formula", /heron/i],
  ['Triangle Area Formulas', /area\s+of\s+(?:a\s+)?triangle|triangle\s+area/i],
  ['Similarity and Ratio Arguments', /similar\s+triangles?|\b(?:aa|sas|sss)\s+similarity\b|ratio\s+of\s+(?:sides|areas|lengths)/i],
  ['Congruence Criteria', /congruent\s+triangles?|\b(?:sss|sas|asa|aas|hl)\s+congruence\b/i],
  ['Trigonometric Definitions and Identities', /\\sin\b|\\cos\b|\\tan\b|\bsine\b|\bcosine\b|trigonometric/i],
  ['Law of Sines', /law\s+of\s+sines|sine\s+rule/i],
  ['Law of Cosines', /law\s+of\s+cosines|cosine\s+rule/i],
  ['Angle Bisector Theorem', /angle\s+bisector/i],
  ['Medians, Centroid, and Median Length Formulas', /\bmedian\b|\bcentroid\b/i],
  ["Ceva's Theorem", /\bceva\b/i],
  ["Menelaus's Theorem", /\bmenelaus\b/i],
  ["Stewart's Theorem", /\bstewart\b/i],
  ['Inscribed Angle Theorem', /inscribed\s+angle/i],
  ['Central Angle Theorem', /central\s+angle/i],
  ['Tangent-Radius Perpendicularity', /tangent.*radius|radius.*tangent|tangent.*perpendicular/i],
  ['Power of a Point', /power\s+of\s+a\s+point/i],
  ['Cyclic Quadrilaterals', /cyclic\s+quadrilateral|opposite\s+angles.*supplement/i],
  ["Ptolemy's Theorem", /ptolemy/i],
  ['Circle Chord, Arc, and Segment Relations', /chord|arc\s+length|sector\s+area|segment\s+area/i],
  ['Tangent and Secant Properties', /secant|tangent\s+segment|tangent\s+line.*circle/i],
  ['Inradius and Circumradius Formulas', /inradius|circumradius|incircle|circumcircle/i],
  ['3D Geometry Formulas', /volume\s+of|surface\s+area|prism|cylinder|\bcone\b|pyramid|\bsphere\b|tetrahedron|\bcube\b/i],
  ['Coordinate Geometry', /coordinate\s+geometry|distance\s+formula|midpoint|slope|line\s+equation|analytic\s+geometry/i],
  ['Shoelace Formula', /shoelace/i],
  ["Pick's Theorem", /pick'?s?\s+theorem|lattice\s+polygon/i],

  // Combinatorics and probability
  ['Fundamental Counting Principle', /fundamental\s+counting|multiplication\s+principle|product\s+rule/i],
  ['Permutations and Combinations', /permutation|combination|\\binom|\bnCr\b/i],
  ["Pascal's Triangle and Identity", /pascal'?s?\s+triangle|pascal'?s?\s+identity/i],
  ['Binomial Coefficient Identities', /binomial\s+coefficient|binomial\s+identity|vandermonde/i],
  ['Stars and Bars', /stars\s+and\s+bars|balls\s+and\s+urns|nonnegative\s+integer\s+solutions/i],
  ['Pigeonhole Principle', /pigeonhole/i],
  ['Basic Probability Definitions', /\bprobability\b|sample\s+space|random\s+variable|\bevent\b/i],
  ['Conditional Probability', /conditional\s+probability|given\s+that.*probability|probability.*given/i],
  ['Linearity of Expectation', /linearity\s+of\s+expectation|expected\s+value|indicator\s+variable/i],
  ['Recursion', /recursi|recurrence|fibonacci/i],
  ['Inclusion-Exclusion', /inclusion[-\s]?exclusion|\bPIE\b/i],
  ['Generating Functions', /generating\s+function|coefficient\s+extraction/i],
  ["Burnside's Lemma", /burnside/i],
  ['Double Counting', /double\s+counting|count.*two\s+ways/i],
  ['Bijections', /bijection|one-to-one\s+correspondence/i],
  ['Graph-Theoretic Counting', /\bgraph\b|\bvertices\b|\bedges\b|degree\s+of\s+a\s+vertex/i],
  ['Invariants and Monovariants', /invariant|monovariant/i],
  ['Extremal Principle', /extremal|largest\s+possible|smallest\s+possible|maximum\s+or\s+minimum/i],
  ['Complementary Counting', /complementary\s+counting|count\s+the\s+complement/i],
  ['Constructive Counting and Casework', /constructive\s+counting|casework|case\s+work/i],

  // Number theory
  ['Divisibility Rules', /divisib|divides|\\mid\b/i],
  ['Prime Factorization', /prime\s+factor|fundamental\s+theorem\s+of\s+arithmetic/i],
  ['GCD and LCM', /\\gcd\b|\bgcd\b|\blcm\b|greatest\s+common\s+divisor|least\s+common\s+multiple/i],
  ['Euclidean Algorithm', /euclidean\s+algorithm|extended\s+euclidean/i],
  ['Modular Arithmetic', /modular\s+arithmetic|\\pmod|\\equiv|modulo|\bmod\b/i],
  ['Chinese Remainder Theorem', /chinese\s+remainder|\bCRT\b/i],
  ["Fermat's Little Theorem", /fermat'?s?\s+little|fermat\s+theorem/i],
  ["Euler's Theorem and Totient Function", /euler'?s?\s+theorem|totient|\\phi\(|euler\s+phi/i],
  ["Wilson's Theorem", /wilson'?s?\s+theorem/i],
  ['Frobenius Coin Problem', /frobenius|chicken\s+mcnugget/i],
  ["Legendre's Formula", /legendre'?s?\s+formula|v_p\(n!\)/i],
  ['Divisor-Count Function', /divisor[-\s]?count|number\s+of\s+(?:positive\s+)?divisors|\\tau\(|\bd\(n\)/i],
  ['Divisor-Sum Function', /divisor[-\s]?sum|sum\s+of\s+(?:positive\s+)?divisors|\\sigma\(/i],
  ['Order of an Element Modulo n', /order\s+of\s+.*modulo|multiplicative\s+order|\bord_/i],
  ['Units-Digit and Remainder Cycles', /units?\s+digit|last\s+digit|remainder\s+cycle|powers?\s+cycle/i],
  ['Parity Arguments', /\bparity\b|even\s+or\s+odd|odd\s+or\s+even/i],
  ['Modular Invariants', /modular\s+invariant/i],
  ['Lifting the Exponent (LTE)', /lifting\s+the\s+exponent|\bLTE\b/i],
  ['Valuations and p-adic Intuition', /valuation|p-adic|\bv_p\b/i],

  // Algebra
  ['Expanding and Factoring', /\b(?:expand(?:ing)?|factor(?:ing|ise|ize)?\s+(?:the\s+)?(?:expression|polynomial|quadratic|trinomial)|difference\s+of\s+squares|sum\s+of\s+cubes)\b/i],
  ['Quadratic Formula and Discriminant', /quadratic\s+formula|discriminant|b\^2\s*-\s*4ac/i],
  ["Vieta's Formulas", /vieta/i],
  ['Polynomial Remainder and Factor Theorem', /remainder\s+theorem|factor\s+theorem/i],
  ['Rational Root Theorem', /rational\s+root/i],
  ['Systems of Equations', /system\s+of\s+equations|substitution|elimination/i],
  ['Arithmetic and Geometric Sequences', /arithmetic\s+(?:sequence|progression)|geometric\s+(?:sequence|progression)|\bsequence\b|\bseries\b/i],
  ['Telescoping Sums', /telescop/i],
  ['Binomial Theorem', /binomial\s+theorem|\(a\s*\+\s*b\)\^n/i],
  ['Logarithm and Exponent Rules', /logarithm|\blog\b|exponent\s+rules|laws?\s+of\s+exponents/i],
  ['AM-GM Inequality', /am[-\s]?gm|arithmetic\s+mean.*geometric\s+mean|geometric\s+mean.*arithmetic\s+mean/i],
  ['Cauchy-Schwarz Inequality', /cauchy[-\s]?schwarz/i],
  ["Jensen's Inequality", /jensen/i],
  ['Rearrangement Inequality', /rearrangement\s+inequality/i],
  ['Convexity and Tangent Line Arguments', /convex(?:ity)?|tangent\s+line\s+(?:argument|method)/i],
  ["De Moivre's Theorem and Roots of Unity", /de\s+moivre|roots?\s+of\s+unity/i],
  ['Substitution and Reparameterization', /substitut|reparameteri[sz]|change\s+of\s+variables/i],
  ['Symmetric and Antisymmetric Expressions', /symmetric|antisymmetric|skew[-\s]?symmetric/i],
  ['Completing the Square in Multiple Variables', /completing\s+the\s+square/i],
];

/**
 * Deterministic keyword inference for offline tagging and demo rows. It only
 * returns canonical taxonomy tags; it never invents a tag from a public topic.
 */
export function inferTechniqueTagsFromText(text, { limit = 12 } = {}) {
  const source = String(text ?? '');
  if (!source.trim()) return [];
  const found = [];
  for (const [tag, pattern] of INFERENCE_PATTERNS) {
    if (pattern.test(source)) found.push(tag);
    if (found.length >= limit) break;
  }
  return normalizeHiddenTags(found, { limit });
}

/** Stored hidden tags win; otherwise infer from the statement for immediate use. */
export function resolveHiddenTags(problem, text = '') {
  const stored = normalizeHiddenTags(problem?.hiddenTags);
  if (stored.length) return stored;
  const topics = Array.isArray(problem?.topics) ? problem.topics.join(' ') : '';
  return inferTechniqueTagsFromText(`${text || ''} ${topics}`);
}

/** Compact taxonomy block for the tagging model prompt. */
export function techniqueTaxonomyPrompt() {
  return TECHNIQUE_CATEGORIES.map(
    (category) => `${category}: ${TECHNIQUE_TAXONOMY[category].join('; ')}`
  ).join('\n');
}

export default {
  TECHNIQUE_TAXONOMY,
  TECHNIQUE_CATEGORIES,
  TECHNIQUE_TAGS,
  normalizeTechniqueTag,
  normalizeHiddenTags,
  inferTechniqueTagsFromText,
  resolveHiddenTags,
  techniqueTaxonomyPrompt,
};
