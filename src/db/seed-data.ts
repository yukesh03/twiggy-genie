import type { Allergen, City, Diet, VegType } from "@/lib/types";
import { hashPassword } from "@/lib/crypto";
import { DEFAULT_CITY_COORDS } from "@/lib/types";

export interface RawRestaurantJson {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface RawDishJson {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: Allergen[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface DemoAccountSeed {
  id: string;
  email: string;
  password: string;
  name: string;
  city: City;
  diet: Diet;
  allergens: Allergen[];
  budget: number;
  address: string;
}

export const DEMO_ACCOUNTS: DemoAccountSeed[] = [
  {
    id: "usr_demo_aarav",
    email: "aarav@twiggy.demo",
    password: "TwiggyDemo!2026",
    name: "Aarav Nair",
    city: "Bengaluru",
    diet: "veg",
    allergens: ["peanut"],
    budget: 450,
    address: DEFAULT_CITY_COORDS.Bengaluru.address,
  },
  {
    id: "usr_demo_meera",
    email: "meera@twiggy.demo",
    password: "TwiggyDemo!2026",
    name: "Meera Shah",
    city: "Mumbai",
    diet: "jain",
    allergens: ["gluten"],
    budget: 600,
    address: DEFAULT_CITY_COORDS.Mumbai.address,
  },
  {
    id: "usr_demo_karthik",
    email: "karthik@twiggy.demo",
    password: "TwiggyDemo!2026",
    name: "Karthik Sundaram",
    city: "Chennai",
    diet: "nonveg",
    allergens: ["shellfish"],
    budget: 700,
    address: DEFAULT_CITY_COORDS.Chennai.address,
  },
];

export const DDL_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    address TEXT NOT NULL,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    city TEXT NOT NULL,
    diet TEXT NOT NULL DEFAULT 'veg',
    allergens JSONB NOT NULL DEFAULT '[]'::jsonb,
    budget INTEGER NOT NULL DEFAULT 500,
    is_eval_user BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS auth_tokens (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    label TEXT NOT NULL DEFAULT 'session',
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS auth_tokens_user_idx ON auth_tokens(user_id)`,
  `CREATE TABLE IF NOT EXISTS restaurants (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    city TEXT NOT NULL,
    cuisine TEXT NOT NULL,
    description TEXT NOT NULL,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    rating DOUBLE PRECISION NOT NULL,
    open_hours TEXT NOT NULL,
    is_open BOOLEAN NOT NULL,
    price_band INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS restaurants_city_idx ON restaurants(city)`,
  `CREATE INDEX IF NOT EXISTS restaurants_cuisine_idx ON restaurants(cuisine)`,
  `CREATE TABLE IF NOT EXISTS dishes (
    id TEXT PRIMARY KEY,
    restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    veg_type TEXT NOT NULL,
    jain_friendly BOOLEAN NOT NULL,
    spice_level INTEGER NOT NULL,
    allergens JSONB NOT NULL DEFAULT '[]'::jsonb,
    price INTEGER NOT NULL,
    prep_minutes INTEGER NOT NULL,
    rating DOUBLE PRECISION NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS dishes_restaurant_idx ON dishes(restaurant_id)`,
  `CREATE TABLE IF NOT EXISTS carts (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    restaurant_id TEXT REFERENCES restaurants(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS cart_items (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    dish_id TEXT NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
    quantity INTEGER NOT NULL,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(user_id, dish_id)
  )`,
  `CREATE TABLE IF NOT EXISTS order_confirmations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
    cart_hash TEXT NOT NULL,
    snapshot JSONB NOT NULL,
    subtotal INTEGER NOT NULL,
    delivery_fee INTEGER NOT NULL,
    taxes INTEGER NOT NULL,
    total INTEGER NOT NULL,
    requires_high_value_reconfirm BOOLEAN NOT NULL DEFAULT FALSE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS confirmations_user_idx ON order_confirmations(user_id)`,
  `CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
    confirmation_id TEXT UNIQUE,
    status TEXT NOT NULL,
    items JSONB NOT NULL,
    subtotal INTEGER NOT NULL,
    delivery_fee INTEGER NOT NULL,
    taxes INTEGER NOT NULL,
    total INTEGER NOT NULL,
    delivery_address TEXT NOT NULL,
    user_lat DOUBLE PRECISION NOT NULL,
    user_lng DOUBLE PRECISION NOT NULL,
    eta_minutes INTEGER NOT NULL,
    distance_km DOUBLE PRECISION NOT NULL,
    stage_interval_sec INTEGER NOT NULL DEFAULT 12,
    placed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS orders_user_idx ON orders(user_id)`,
  `CREATE TABLE IF NOT EXISTS order_events (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    message TEXT NOT NULL,
    rider_lat DOUBLE PRECISION,
    rider_lng DOUBLE PRECISION,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS order_events_order_idx ON order_events(order_id)`,
  `CREATE TABLE IF NOT EXISTS user_preferences (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    order_count INTEGER NOT NULL DEFAULT 0,
    favorite_restaurant_id TEXT,
    favorite_restaurant_name TEXT,
    favorite_dish_id TEXT,
    favorite_dish_name TEXT,
    dish_counts JSONB NOT NULL DEFAULT '{}'::jsonb,
    restaurant_counts JSONB NOT NULL DEFAULT '{}'::jsonb,
    avg_spice_level DOUBLE PRECISION NOT NULL DEFAULT 2,
    avg_spend INTEGER NOT NULL DEFAULT 0,
    last_order_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS chat_threads (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT 'New order chat',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS chat_threads_user_idx ON chat_threads(user_id)`,
  `CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    parts JSONB NOT NULL,
    text_content TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS chat_messages_thread_idx ON chat_messages(thread_id)`,
  `CREATE TABLE IF NOT EXISTS group_orders (
    code TEXT PRIMARY KEY,
    host_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    restaurant_id TEXT REFERENCES restaurants(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    city TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'OPEN',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS group_order_members (
    id TEXT PRIMARY KEY,
    group_code TEXT NOT NULL REFERENCES group_orders(code) ON DELETE CASCADE,
    name TEXT NOT NULL,
    diet TEXT NOT NULL DEFAULT 'nonveg',
    allergens JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_host BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS group_members_code_idx ON group_order_members(group_code)`,
  `CREATE TABLE IF NOT EXISTS group_order_items (
    id TEXT PRIMARY KEY,
    group_code TEXT NOT NULL REFERENCES group_orders(code) ON DELETE CASCADE,
    member_id TEXT NOT NULL REFERENCES group_order_members(id) ON DELETE CASCADE,
    dish_id TEXT NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
    quantity INTEGER NOT NULL DEFAULT 1,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS group_items_code_idx ON group_order_items(group_code)`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    action TEXT NOT NULL,
    status TEXT NOT NULL,
    reason TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs(created_at)`,
];

export function buildDemoUserRows() {
  return DEMO_ACCOUNTS.map((acc) => {
    const coords = DEFAULT_CITY_COORDS[acc.city];
    return {
      id: acc.id,
      email: acc.email,
      passwordHash: hashPassword(acc.password),
      name: acc.name,
      address: acc.address,
      lat: coords.lat,
      lng: coords.lng,
      city: acc.city,
      diet: acc.diet,
      allergens: acc.allergens,
      budget: acc.budget,
      isEvalUser: false,
    };
  });
}
