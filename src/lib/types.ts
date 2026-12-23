export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const ALLERGENS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const CITIES = [
  "Bengaluru",
  "Chennai",
  "Delhi",
  "Hyderabad",
  "Mumbai",
  "Pune",
] as const;
export type City = (typeof CITIES)[number];

export const CUISINES = [
  "Biryani",
  "Chinese",
  "Desserts",
  "Healthy",
  "North Indian",
  "Seafood",
  "South Indian",
  "Street Food",
] as const;
export type Cuisine = (typeof CUISINES)[number];

export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ACTIVE_PROGRESSION: OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

export const CANCELLABLE_STATUSES: OrderStatus[] = ["PLACED", "ACCEPTED"];

export const DEFAULT_CITY_COORDS: Record<
  City,
  { lat: number; lng: number; address: string }
> = {
  Bengaluru: {
    lat: 12.9716,
    lng: 77.5946,
    address: "100 Feet Road, Indiranagar, Bengaluru",
  },
  Chennai: {
    lat: 13.0604,
    lng: 80.2496,
    address: "Nungambakkam High Road, Chennai",
  },
  Delhi: {
    lat: 28.6139,
    lng: 77.209,
    address: "Connaught Place, New Delhi",
  },
  Hyderabad: {
    lat: 17.392,
    lng: 78.4867,
    address: "Banjara Hills Road 12, Hyderabad",
  },
  Mumbai: {
    lat: 19.076,
    lng: 72.8777,
    address: "Bandra West, Mumbai",
  },
  Pune: {
    lat: 18.5204,
    lng: 73.8567,
    address: "Koregaon Park, Pune",
  },
};

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  city: City;
  diet: Diet;
  allergens: Allergen[];
  budget: number;
  isEvalUser: boolean;
  createdAt: string;
}

export interface RestaurantRecord {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface SafeRestaurant extends RestaurantRecord {
  descriptionSanitized: string;
  injectionDetected: boolean;
  securityFlags: string[];
  dataTrust: "untrusted_restaurant_content";
  distanceKm: number;
  travelMinutes: number;
  estimatedEtaMinutes: number;
  minDishPrice: number;
  safeDishCount: number;
}

export interface DishRecord {
  id: string;
  restaurantId: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: Allergen[];
  price: number;
  prepMinutes: number;
  rating: number;
}

export interface EvaluatedDish extends DishRecord {
  restaurantName: string;
  restaurantCity: string;
  restaurantCuisine: string;
  restaurantIsOpen: boolean;
  restaurantRating: number;
  distanceKm: number;
  travelMinutes: number;
  etaMinutes: number;
  isSafeForUser: boolean;
  blockedReasons: string[];
  estimatedTotalWithDelivery: number;
}

export interface CartItemView {
  dishId: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: Allergen[];
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  prepMinutes: number;
  isSafeForUser: boolean;
  blockedReasons: string[];
  notes: string | null;
}

export interface OrderPricing {
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  total: number;
  freeDeliveryThreshold: number;
  amountToFreeDelivery: number;
}

export interface CartView {
  userId: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    isOpen: boolean;
    openHours: string;
    rating: number;
    distanceKm: number;
    travelMinutes: number;
    injectionDetected: boolean;
  } | null;
  items: CartItemView[];
  itemCount: number;
  pricing: OrderPricing;
  etaMinutes: number | null;
  guardrails: {
    allSafe: boolean;
    dietOk: boolean;
    allergensOk: boolean;
    restaurantOpen: boolean;
    overUserBudget: boolean;
    requiresHighValueReconfirm: boolean;
    highValueThreshold: number;
    violations: string[];
    warnings: string[];
  };
  activeConfirmationId: string | null;
}

export interface PreviewOrderResult {
  confirmation_id: string;
  expires_at: string;
  expires_in_seconds: number;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    is_open: boolean;
  };
  items: Array<{
    dish_id: string;
    name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
    veg_type: VegType;
    jain_friendly: boolean;
    spice_level: number;
    allergens: Allergen[];
  }>;
  pricing: {
    subtotal: number;
    delivery_fee: number;
    taxes: number;
    total: number;
  };
  delivery_address: string;
  eta: {
    prep_minutes: number;
    travel_minutes: number;
    total_eta_minutes: number;
    distance_km: number;
  };
  guardrails: {
    diet_ok: boolean;
    allergens_ok: boolean;
    restaurant_open: boolean;
    over_user_budget: boolean;
    requires_high_value_reconfirm: boolean;
    high_value_threshold: number;
    user_diet: Diet;
    user_allergens: Allergen[];
    user_budget: number;
  };
  warnings: string[];
  next_step: string;
}

export interface OrderEventView {
  id: string;
  status: OrderStatus;
  message: string;
  riderLat: number | null;
  riderLng: number | null;
  createdAt: string;
}

export interface OrderView {
  id: string;
  userId: string;
  restaurantId: string;
  restaurantName: string;
  restaurantCity: string;
  restaurantLat: number;
  restaurantLng: number;
  status: OrderStatus;
  items: Array<{
    dishId: string;
    name: string;
    vegType: VegType;
    jainFriendly: boolean;
    spiceLevel: number;
    allergens: Allergen[];
    unitPrice: number;
    quantity: number;
    lineTotal: number;
    prepMinutes: number;
  }>;
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  total: number;
  deliveryAddress: string;
  userLat: number;
  userLng: number;
  etaMinutes: number;
  remainingEtaMinutes: number;
  distanceKm: number;
  placedAt: string;
  updatedAt: string;
  stageIntervalSec: number;
  cancellable: boolean;
  riderLat: number | null;
  riderLng: number | null;
  progressPercent: number;
  events: OrderEventView[];
}

export interface GuardrailErrorPayload {
  ok: false;
  code:
    | "UNAUTHENTICATED"
    | "NOT_FOUND"
    | "FORBIDDEN"
    | "VALIDATION_ERROR"
    | "RESTAURANT_CLOSED"
    | "DIET_VIOLATION"
    | "ALLERGEN_VIOLATION"
    | "EMPTY_CART"
    | "DIFFERENT_RESTAURANT"
    | "CONFIRMATION_REQUIRED"
    | "INVALID_CONFIRMATION"
    | "CONFIRMATION_EXPIRED"
    | "CONFIRMATION_ALREADY_USED"
    | "CART_MODIFIED_AFTER_PREVIEW"
    | "HIGH_VALUE_RECONFIRM_REQUIRED"
    | "ORDER_NOT_CANCELLABLE"
    | "GROUP_LOCKED";
  message: string;
  details?: Record<string, unknown>;
}
