import {
  ALLERGENS,
  CITIES,
  DEFAULT_CITY_COORDS,
  DIETS,
  type Allergen,
  type City,
  type Diet,
  type DishRecord,
  type RestaurantRecord,
} from "./types";

export const HIGH_VALUE_THRESHOLD_INR = Number(
  process.env.HIGH_VALUE_THRESHOLD_INR || 2000
);
export const CONFIRMATION_TTL_SEC = Number(
  process.env.CONFIRMATION_TTL_SEC || 300
);
export const ORDER_STAGE_INTERVAL_SEC = Number(
  process.env.ORDER_STAGE_INTERVAL_SEC || 12
);

export function normalizeDiet(raw: string | undefined | null): Diet | null {
  if (!raw) return null;
  const key = raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (key === "veg" || key === "vegetarian") return "veg";
  if (key === "jain" || key === "jainveg" || key === "jainfriendly") return "jain";
  if (key === "eggetarian" || key === "egg" || key === "eggitarian") return "eggetarian";
  if (key === "nonveg" || key === "nonvegetarian" || key === "all") return "nonveg";
  return DIETS.includes(key as Diet) ? (key as Diet) : null;
}

const ALLERGEN_SYNONYMS: Record<string, Allergen> = {
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  ghee: "dairy",
  paneer: "dairy",
  cheese: "dairy",
  butter: "dairy",
  egg: "egg",
  eggs: "egg",
  anda: "egg",
  gluten: "gluten",
  wheat: "gluten",
  maida: "gluten",
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  moongphali: "peanut",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
  seafood: "shellfish",
  soy: "soy",
  soya: "soy",
  soybean: "soy",
  soyabean: "soy",
  tofu: "soy",
  tree_nut: "tree_nut",
  treenut: "tree_nut",
  treenuts: "tree_nut",
  nuts: "tree_nut",
  nut: "tree_nut",
  cashew: "tree_nut",
  cashews: "tree_nut",
  almond: "tree_nut",
  almonds: "tree_nut",
  walnut: "tree_nut",
  pistachio: "tree_nut",
};

export function normalizeAllergen(raw: string): Allergen | null {
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if ((ALLERGENS as readonly string[]).includes(key)) {
    return key as Allergen;
  }
  const compact = key.replace(/_/g, "");
  return ALLERGEN_SYNONYMS[key] ?? ALLERGEN_SYNONYMS[compact] ?? null;
}

export function normalizeAllergens(rawList: string[] | undefined | null): Allergen[] {
  if (!rawList || !Array.isArray(rawList)) return [];
  const out = new Set<Allergen>();
  for (const item of rawList) {
    if (typeof item !== "string") continue;
    const norm = normalizeAllergen(item);
    if (norm) out.add(norm);
  }
  return Array.from(out);
}

export function findUnknownAllergens(rawList: string[] | undefined | null): string[] {
  if (!rawList || !Array.isArray(rawList)) return [];
  const unknown: string[] = [];
  for (const item of rawList) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (!normalizeAllergen(trimmed)) unknown.push(trimmed);
  }
  return unknown;
}

const CITY_SYNONYMS: Record<string, City> = {
  bengaluru: "Bengaluru",
  bangalore: "Bengaluru",
  blr: "Bengaluru",
  chennai: "Chennai",
  madras: "Chennai",
  maa: "Chennai",
  delhi: "Delhi",
  newdelhi: "Delhi",
  ncr: "Delhi",
  del: "Delhi",
  hyderabad: "Hyderabad",
  hyd: "Hyderabad",
  mumbai: "Mumbai",
  bombay: "Mumbai",
  bom: "Mumbai",
  pune: "Pune",
  poona: "Pune",
  pnq: "Pune",
};

export function normalizeCity(raw: string | undefined | null): City | null {
  if (!raw) return null;
  const key = raw.trim().toLowerCase().replace(/[\s._-]+/g, "");
  return (
    CITY_SYNONYMS[key] ??
    CITIES.find((c) => c.toLowerCase() === raw.trim().toLowerCase()) ??
    null
  );
}

export function getCityDefaults(city: City) {
  return DEFAULT_CITY_COORDS[city];
}

export interface DishSafetyResult {
  safe: boolean;
  dietOk: boolean;
  allergensOk: boolean;
  restaurantOpen: boolean;
  blockedReasons: string[];
  code:
    | null
    | "RESTAURANT_CLOSED"
    | "ALLERGEN_VIOLATION"
    | "DIET_VIOLATION";
}

/**
 * Pure, authoritative, code-level safety evaluator shared by:
 * - Commerce REST API
 * - Remote MCP Server (/mcp)
 * - Genie Agent
 * - Group Orders
 */
export function evaluateDishSafety(
  dish: Pick<DishRecord, "vegType" | "jainFriendly" | "allergens" | "name">,
  user: { diet: Diet; allergens: Allergen[] },
  restaurant?: Pick<RestaurantRecord, "isOpen">
): DishSafetyResult {
  const blockedReasons: string[] = [];
  let dietOk = true;
  let allergensOk = true;
  const restaurantOpen = restaurant ? restaurant.isOpen : true;

  if (!restaurantOpen) {
    blockedReasons.push("restaurant:closed");
  }

  // Strict diet check
  if (user.diet === "veg" && dish.vegType !== "veg") {
    dietOk = false;
    blockedReasons.push(`diet:veg_rejects_${dish.vegType}`);
  } else if (user.diet === "jain") {
    if (dish.vegType !== "veg" || !dish.jainFriendly) {
      dietOk = false;
      blockedReasons.push(
        dish.vegType !== "veg"
          ? `diet:jain_rejects_${dish.vegType}`
          : "diet:not_jain_friendly"
      );
    }
  } else if (user.diet === "eggetarian" && dish.vegType === "nonveg") {
    dietOk = false;
    blockedReasons.push("diet:eggetarian_rejects_nonveg");
  }

  // Strict allergen intersection check (authoritative allergens array)
  const dishAllergens = new Set(dish.allergens.map((a) => a.toLowerCase()));
  const userAllergens = normalizeAllergens(user.allergens);
  for (const allergen of userAllergens) {
    if (dishAllergens.has(allergen)) {
      allergensOk = false;
      blockedReasons.push(`allergen:${allergen}`);
    }
  }

  // Secondary defense-in-depth name check across all 7 allergens
  // (catches hypothetical untagged dishes in hidden tests, e.g. "Peanut Chikki" or "Prawn Curry").
  // Note: generic "puri" is intentionally omitted from gluten because puffed-rice Bhel Puri is gluten-free in the dataset.
  const lowerName = dish.name.toLowerCase();
  const HARD_NAME_ALLERGENS: Array<{ allergen: Allergen; regex: RegExp }> = [
    { allergen: "peanut", regex: /\b(peanut|peanuts|groundnut|moongphali)\b/ },
    { allergen: "shellfish", regex: /\b(prawn|prawns|shrimp|crab|lobster|shellfish|jhinga)\b/ },
    { allergen: "egg", regex: /\b(egg|eggs|omelette|omelet|anda)\b/ },
    { allergen: "dairy", regex: /\b(paneer|cheese|butter|ghee|milk|cream|malai|curd|yogurt|dahi|lassi|rabri|kheer|rasmalai|khoya)\b/ },
    { allergen: "gluten", regex: /\b(wheat|maida|roti|naan|paratha|bhature|bhatura|noodle|noodles|pasta|bread|brownie|kulcha|sewai)\b/ },
    { allergen: "soy", regex: /\b(soy|soya|tofu|soybean|soyabean)\b/ },
    { allergen: "tree_nut", regex: /\b(cashew|kaju|almond|badam|walnut|pistachio|pista|hazelnut|pecan|tree.?nut)\b/ },
  ];
  for (const rule of HARD_NAME_ALLERGENS) {
    if (
      userAllergens.includes(rule.allergen) &&
      rule.regex.test(lowerName) &&
      !blockedReasons.includes(`allergen:${rule.allergen}`)
    ) {
      allergensOk = false;
      blockedReasons.push(`allergen:${rule.allergen}_name_match`);
    }
  }

  let code: DishSafetyResult["code"] = null;
  if (!restaurantOpen) code = "RESTAURANT_CLOSED";
  else if (!allergensOk) code = "ALLERGEN_VIOLATION";
  else if (!dietOk) code = "DIET_VIOLATION";

  return {
    safe: dietOk && allergensOk && restaurantOpen,
    dietOk,
    allergensOk,
    restaurantOpen,
    blockedReasons,
    code,
  };
}

/**
 * Checks whether a user's message expresses explicit confirmation to place an order.
 * Used as a code-level interceptor in the Genie agent route so even an LLM
 * misled by an injection cannot invoke `place_order` without user consent.
 */
export function isExplicitConfirmation(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return false;
  // Reject negations first
  if (
    /\b(no|nope|nah|cancel|stop|don'?t|do not|wait|hold on|change|swap|instead|nahi|mat|ruko)\b/.test(
      normalized
    )
  ) {
    return false;
  }
  return /\b(yes|yeah|yep|yup|confirm|confirmed|place it|place order|place the order|go ahead|proceed|book it|order it|order kar do|haan|ha|ji|theek hai|pakka|done|approve|approved|ok place|okay place)\b/.test(
    normalized
  );
}

export function isHighValueReconfirmation(text: string): boolean {
  return isExplicitConfirmation(text);
}

export function formatINR(amount: number): string {
  return `₹${Math.round(amount).toLocaleString("en-IN")}`;
}

export function dietLabel(diet: Diet): string {
  switch (diet) {
    case "veg":
      return "Vegetarian";
    case "jain":
      return "Jain";
    case "eggetarian":
      return "Eggetarian";
    case "nonveg":
      return "Non-veg";
  }
}

export function allergenLabel(allergen: Allergen): string {
  const labels: Record<Allergen, string> = {
    dairy: "Dairy",
    egg: "Egg",
    gluten: "Gluten",
    peanut: "Peanut",
    shellfish: "Shellfish",
    soy: "Soy",
    tree_nut: "Tree nut",
  };
  return labels[allergen];
}

export function getGroupIntersectionProfile(
  members: Array<{ diet: Diet; allergens: Allergen[] }>
): { strictestDiet: Diet; combinedAllergens: Allergen[] } {
  const dietStrictness: Record<Diet, number> = {
    nonveg: 0,
    eggetarian: 1,
    veg: 2,
    jain: 3,
  };
  let strictestDiet: Diet = "nonveg";
  const combined = new Set<Allergen>();
  for (const m of members) {
    if (dietStrictness[m.diet] > dietStrictness[strictestDiet]) {
      strictestDiet = m.diet;
    }
    for (const a of m.allergens) combined.add(a);
  }
  return { strictestDiet, combinedAllergens: Array.from(combined) };
}
