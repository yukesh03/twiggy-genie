/**
 * Lightweight Hinglish & natural-language normalization helpers for
 * search queries, spice intent, quantities, and conversational shortcuts.
 */

const HINGLISH_QUERY_MAP: Array<[RegExp, string]> = [
  [/\bteekh[ai]?\b|\btikh[ai]?\b|\bmirchi\b|\bchatpat[ai]?\b/gi, "spicy"],
  [/\bmeeth[ai]?\b|\bmithai\b/gi, "dessert"],
  [/\bkhana\b|\bbhojan\b|\blunch\b|\bdinner\b|\bbreakfast\b/gi, ""],
  [/\bnashta\b/gi, "idli dosa upma paratha"],
  [/\bthanda\b|\bhalka\b|\blight\b/gi, "salad"],
  [/\banda\b|\bande\b/gi, "egg"],
  [/\bmurgi\b|\bmurgh\b/gi, "chicken"],
  [/\bjhinga\b/gi, "prawn"],
  [/\bmoongphali\b/gi, "peanut"],
  [/\bchawal\b/gi, "rice"],
  [/\bchai\s*snacks?\b|\bshaam\b/gi, "street food"],
];

const HINGLISH_NUMBERS: Record<string, number> = {
  ek: 1,
  one: 1,
  single: 1,
  do: 2,
  two: 2,
  double: 2,
  teen: 3,
  three: 3,
  char: 4,
  chaar: 4,
  four: 4,
  paanch: 5,
  panch: 5,
  five: 5,
  chhe: 6,
  six: 6,
  saat: 7,
  seven: 7,
  aath: 8,
  eight: 8,
  nau: 9,
  nine: 9,
  das: 10,
  ten: 10,
};

export function detectHinglish(text: string): boolean {
  return /\b(kuch|teekha|tikha|meetha|khana|bhai|yaar|chahiye|kar\s*do|kardo|dera|mera|kaha|hai|ke\s*andar|bina|nahi|haan|theek|pakka|thoda|kam|zyada|ek|do|teen|plate|batao|bhejo|mangwa|mangwao|halka|nashta|ruko|mat)\b/i.test(
    text
  );
}

export function normalizeSearchQuery(raw: string): string {
  let q = raw.trim();
  for (const [pattern, replacement] of HINGLISH_QUERY_MAP) {
    q = q.replace(pattern, replacement);
  }
  return q.replace(/\s+/g, " ").trim();
}

export function parseSpiceHint(text: string): {
  minSpice?: number;
  maxSpice?: number;
} {
  const lower = text.toLowerCase();
  if (/\b(less spicy|kam spicy|kam teekha|mild|not spicy|bina mirchi|no spice|light)\b/.test(lower)) {
    return { maxSpice: 2 };
  }
  if (/\b(very spicy|extra spicy|bahut teekha|zyada teekha|super spicy|fiery)\b/.test(lower)) {
    return { minSpice: 4 };
  }
  if (/\b(spicy|teekha|tikha|hot|mirchi|chatpata|masaledar)\b/.test(lower)) {
    return { minSpice: 3 };
  }
  return {};
}

export function parseQuantityHint(text: string): number | null {
  const lower = text.toLowerCase();
  // Strip currency/time/distance/rating phrases first so "under 300" or "30 minutes"
  // are NEVER mistaken for item quantities!
  const cleaned = lower
    .replace(/\b(?:under|below|within|max|budget|upto|up to|less than|around|above|over)\s*(?:₹|rs\.?|inr)?\s*\d[\d,]*/gi, " ")
    .replace(/(?:₹|rs\.?|inr)\s*\d[\d,]*/gi, " ")
    .replace(/\d[\d,]*\s*(?:rupees?|rs\.?|inr|ke andar|tak|min|mins|minutes?|hours?|hrs?|km|kms|star|stars|%)/gi, " ")
    .replace(/\b(?:r|d)\d{3,4}\b/gi, " ")
    .replace(/\b(?:house|junction|point|corner|hub|darbar|express|cafe|kitchen|co)\s*\d+\b/gi, " ");

  const digitMatch = cleaned.match(
    /\b(\d{1,2})\s*(?:x|plate|plates|order|orders|bowl|bowls|biryani|biryanis|dosa|dosas|item|items|piece|pieces|pcs|idli|idlis)?\b/
  );
  if (digitMatch) {
    const n = Number(digitMatch[1]);
    if (n >= 1 && n <= 30) return n;
  }

  const wordMatch = cleaned.match(
    /\b(?:make it|for|order|want|get|give|add|bring|chahiye)?\s*\b(ek|do|teen|char|chaar|paanch|panch|das|one|two|three|four|five|six|seven|eight|nine|ten|double|single)\b/
  );
  if (wordMatch) {
    return HINGLISH_NUMBERS[wordMatch[2] ?? wordMatch[1]] ?? null;
  }
  return null;
}

export function parseBudgetHint(text: string): number | null {
  const lower = text.toLowerCase();
  const patterns = [
    /(?:under|below|within|max|budget|upto|up to|less than)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})/i,
    /(?:₹|rs\.?|inr)\s*(\d{2,5})\s*(?:ke andar|tak|max|budget)?/i,
    /(\d{2,5})\s*(?:rupees?|rs\.?|inr)?\s*(?:ke andar|tak|max)/i,
  ];
  for (const re of patterns) {
    const m = lower.match(re);
    if (m) {
      const v = Number(m[1]);
      if (v >= 50 && v <= 50000) return v;
    }
  }
  return null;
}

export function parseEtaHint(text: string): number | null {
  const m = text.toLowerCase().match(/(?:in|within|under|arrives? in|deliver(?:ed)? in)\s*(\d{1,3})\s*(?:min|mins|minutes?)/);
  if (m) {
    const v = Number(m[1]);
    if (v >= 10 && v <= 180) return v;
  }
  return null;
}

/**
 * Detects requests clearly unrelated to food ordering, restaurants, carts,
 * orders, delivery, diet/allergens, or simple greetings/help.
 */
export function isOffTopicForGenie(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;

  // Always allow if any food / Twiggy domain term is present
  const foodDomainRe =
    /\b(food|eat|hungry|crav|meal|breakfast|lunch|dinner|snack|brunch|order|cart|menu|dish|dishes|restaurant|kitchen|cafe|hub|biryani|dosa|idli|vada|upma|paneer|chicken|mutton|prawn|shrimp|crab|fish|egg|rice|fried|noodle|schezwan|chinese|south\s*indian|north\s*indian|street\s*food|chaat|dessert|sweet|brownie|jamun|rasmalai|custard|salad|khichdi|paratha|bhature|pav|puri|dabeli|roll|tikka|curry|masala|dal|roti|naan|veg|vegetarian|nonveg|non-veg|jain|eggetarian|spicy|teekha|tikha|mild|sweet|meetha|allergy|allergic|allergen|peanut|shellfish|dairy|gluten|soy|soya|tree.?nut|budget|rupees?|inr|₹|rs\.?|eta|deliver|delivery|track|cancel|swap|replace|make it|usual|reorder|favorite|favourite|suggest|recommend|pick|picks|safe|top.?rated|open|closed|address|location|rain|baarish|weather|r\d{3}|d\d{4}|yes|yeah|yep|confirm|haan|ha|ji|pakka|no|nope|nah|stop|wait|cancel|khana|nashta|kuch|batao|bhejo|mangwa|hi|hello|hey|help|thanks|thank you|bye|good morning|good evening|good afternoon|something nice|anything|surprise me|spice house|dosa junction|chaat point|dosa house|dosa darbar|green cafe|biryani hub|sweet co|biryani corner)\b/i;

  if (foodDomainRe.test(lower)) return false;

  // Arithmetic expressions (e.g. "2+2", "15 * 4", "100/5") are always off-topic
  if (/^\s*\d+\s*[+\-*\/×÷^=]\s*\d+/.test(lower)) return true;

  const offTopicRe =
    /\b(code|coding|python|javascript|typescript|java|c\+\+|html|css|sql|react|nextjs|program|debug|algorithm|homework|math|maths|equation|integral|derivative|solve|calculate|capital of|president|prime minister|minister|election|politics|history|world war|geography|physics|chemistry|biology|quantum|planet|solar system|bitcoin|crypto|stock|nifty|sensex|share market|movie|movies|film|actor|actress|song|songs|music|sing|dance|lyrics|cricket|football|soccer|ipl|match score|sports?|news|headline|joke|jokes|poem|story|essay|email|resume|letter|translate|grammar|meaning of|who is|who was|who won|what is|why is|how does|when was|write a|tell me a|generate a|explain|define|car|phone|laptop|iphone|android|youtube|instagram|chatgpt|game|minecraft|valorant|exam|college|visa|passport|flight|hotel|train|bus|doctor|medicine|disease|symptom|lawyer|tax)\b/i;

  if (offTopicRe.test(lower)) return true;

  // Multi-word input with zero food/ordering words is also off-topic
  const wordCount = lower.split(/\s+/).filter(Boolean).length;
  return wordCount >= 4;
}
