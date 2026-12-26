import { DEFAULT_CITY_COORDS, type City, type UserProfile } from "./types";
import { searchDishes } from "./commerce";

export interface WeatherContext {
  city: string;
  temperatureC: number;
  condition: string;
  isRainy: boolean;
  isHot: boolean;
  source: "open-meteo" | "seasonal-fallback";
  timeSlot: "breakfast" | "lunch" | "evening" | "dinner" | "late_night";
  istHour: number;
  greeting: string;
  suggestionHeadline: string;
}

const SEASONAL_FALLBACK: Record<City, { temp: number; condition: string; rainy: boolean }> = {
  Bengaluru: { temp: 23, condition: "Pleasant breeze", rainy: false },
  Chennai: { temp: 29, condition: "Warm coastal air", rainy: false },
  Delhi: { temp: 18, condition: "Crisp winter sky", rainy: false },
  Hyderabad: { temp: 25, condition: "Clear evening", rainy: false },
  Mumbai: { temp: 27, condition: "Humid & breezy", rainy: false },
  Pune: { temp: 22, condition: "Mild & clear", rainy: false },
};

function mapWmoCode(code: number): { condition: string; rainy: boolean } {
  if (code === 0) return { condition: "Clear sky", rainy: false };
  if (code <= 3) return { condition: "Partly cloudy", rainy: false };
  if (code <= 49) return { condition: "Misty", rainy: false };
  if (code <= 69) return { condition: "Rain showers", rainy: true };
  if (code <= 82) return { condition: "Light rain", rainy: true };
  if (code >= 95) return { condition: "Thunderstorm", rainy: true };
  return { condition: "Cloudy", rainy: false };
}

function getIstHour(): number {
  const now = new Date();
  const istMs = now.getTime() + 5.5 * 60 * 60 * 1000;
  return new Date(istMs).getUTCHours();
}

function getTimeSlot(hour: number): WeatherContext["timeSlot"] {
  if (hour >= 5 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 16) return "lunch";
  if (hour >= 16 && hour < 19) return "evening";
  if (hour >= 19 && hour < 23) return "dinner";
  return "late_night";
}

const weatherCache = new Map<
  string,
  { expiresAt: number; data: { temp: number; condition: string; rainy: boolean; source: "open-meteo" | "seasonal-fallback" } }
>();

export async function getWeatherContext(city: City): Promise<WeatherContext> {
  const istHour = getIstHour();
  const timeSlot = getTimeSlot(istHour);
  const cached = weatherCache.get(city);

  let weather = cached && cached.expiresAt > Date.now() ? cached.data : null;

  if (!weather && process.env.DISABLE_LIVE_WEATHER !== "true") {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 700);
    try {
      const coords = DEFAULT_CITY_COORDS[city];
      const res = await fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lng}&current=temperature_2m,weather_code&timezone=Asia%2FKolkata`,
        { signal: controller.signal, cache: "no-store" }
      );
      if (res.ok) {
        const json = (await res.json()) as {
          current?: { temperature_2m?: number; weather_code?: number };
        };
        if (
          typeof json.current?.temperature_2m === "number" &&
          typeof json.current?.weather_code === "number"
        ) {
          const mapped = mapWmoCode(json.current.weather_code);
          weather = {
            temp: Math.round(json.current.temperature_2m),
            condition: mapped.condition,
            rainy: mapped.rainy,
            source: "open-meteo",
          };
          weatherCache.set(city, {
            expiresAt: Date.now() + 1000 * 60 * 15,
            data: weather,
          });
        }
      }
    } catch {
      // Fallback cleanly below
    } finally {
      clearTimeout(timeout);
    }
  }

  if (!weather) {
    const fb = SEASONAL_FALLBACK[city] ?? { temp: 25, condition: "Clear", rainy: false };
    weather = { ...fb, source: "seasonal-fallback" };
  }

  const isHot = weather.temp >= 30;
  let greeting = "Good evening";
  if (timeSlot === "breakfast") greeting = "Good morning";
  else if (timeSlot === "lunch") greeting = "Good afternoon";
  else if (timeSlot === "evening") greeting = "Good evening";
  else if (timeSlot === "late_night") greeting = "Late-night cravings?";

  let suggestionHeadline = "Fresh picks matched to your diet";
  if (weather.rainy) {
    suggestionHeadline = `Rainy in ${city} — hot, comforting & spicy picks`;
  } else if (isHot) {
    suggestionHeadline = `Warm ${weather.temp}°C in ${city} — light & refreshing bowls`;
  } else if (timeSlot === "breakfast") {
    suggestionHeadline = `Crisp breakfast favourites across ${city}`;
  } else if (timeSlot === "lunch") {
    suggestionHeadline = `Quick lunches under 30 min in ${city}`;
  } else if (timeSlot === "evening") {
    suggestionHeadline = `Chai-time street food & bites in ${city}`;
  } else if (timeSlot === "late_night") {
    suggestionHeadline = `Open-late kitchens ready right now`;
  } else {
    suggestionHeadline = `Cozy dinner ideas in ${city} (${weather.temp}°C)`;
  }

  return {
    city,
    temperatureC: weather.temp,
    condition: weather.condition,
    isRainy: weather.rainy,
    isHot,
    source: weather.source,
    timeSlot,
    istHour,
    greeting,
    suggestionHeadline,
  };
}

export async function getContextualSuggestions(user: UserProfile) {
  const weather = await getWeatherContext(user.city);

  let filters: Parameters<typeof searchDishes>[1] = {
    city: user.city,
    safeOnly: true,
    openOnly: true,
    maxPrice: Math.min(user.budget, 400),
    limit: 6,
  };

  if (weather.isRainy) {
    filters = { ...filters, minSpice: 3, sort: "spice" };
  } else if (weather.isHot) {
    filters = { ...filters, maxSpice: 2, sort: "eta" };
  } else if (weather.timeSlot === "breakfast") {
    filters = { ...filters, cuisine: "South Indian", sort: "eta" };
  } else if (weather.timeSlot === "evening") {
    filters = { ...filters, cuisine: "Street Food", sort: "rating" };
  } else if (weather.timeSlot === "lunch") {
    filters = { ...filters, maxEta: 35, sort: "rating" };
  } else {
    filters = { ...filters, sort: "rating" };
  }

  let results = await searchDishes(user, filters);
  if (results.dishes.length < 3) {
    // Broaden if user's diet/allergens leave too few dishes for that exact cuisine
    results = await searchDishes(user, {
      city: user.city,
      safeOnly: true,
      openOnly: true,
      sort: "rating",
      limit: 6,
    });
  }

  const quickPrompts = [
    `Order something spicy under ₹${Math.min(user.budget, 300)} in 30 min`,
    weather.isRainy
      ? "Baarish mein kuch garma-garam aur teekha batao"
      : "What's quick and light right now?",
    user.diet === "jain" ? "Show me gluten-free Jain dishes" : "Show top rated safe picks",
    "What is my usual order?",
  ];

  return {
    weather,
    dishes: results.dishes,
    quickPrompts,
  };
}
