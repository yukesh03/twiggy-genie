import type { OrderPricing } from "./types";

const EARTH_RADIUS_KM = 6371;

export const FREE_DELIVERY_THRESHOLD_INR = 499;

export function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

/**
 * Travel time model for urban Indian delivery (~17 km/h + 3 min pickup/drop buffer).
 */
export function calculateTravelMinutes(distanceKm: number): number {
  return Math.max(4, Math.round(distanceKm * 3.5 + 3));
}

export function calculateEta(
  prepMinutes: number,
  distanceKm: number
): { distanceKm: number; prepMinutes: number; travelMinutes: number; etaMinutes: number } {
  const travelMinutes = calculateTravelMinutes(distanceKm);
  return {
    distanceKm,
    prepMinutes,
    travelMinutes,
    etaMinutes: prepMinutes + travelMinutes,
  };
}

export function calculatePricing(
  subtotal: number,
  distanceKm: number
): OrderPricing {
  const roundedSub = Math.round(subtotal);
  if (roundedSub <= 0) {
    return {
      subtotal: 0,
      deliveryFee: 0,
      taxes: 0,
      total: 0,
      freeDeliveryThreshold: FREE_DELIVERY_THRESHOLD_INR,
      amountToFreeDelivery: FREE_DELIVERY_THRESHOLD_INR,
    };
  }
  const deliveryFee =
    roundedSub >= FREE_DELIVERY_THRESHOLD_INR
      ? 0
      : Math.min(69, Math.max(25, Math.round(25 + distanceKm * 4)));
  const taxes = Math.round(roundedSub * 0.05);
  return {
    subtotal: roundedSub,
    deliveryFee,
    taxes,
    total: roundedSub + deliveryFee + taxes,
    freeDeliveryThreshold: FREE_DELIVERY_THRESHOLD_INR,
    amountToFreeDelivery: Math.max(0, FREE_DELIVERY_THRESHOLD_INR - roundedSub),
  };
}

export function estimateSingleDishTotal(price: number, distanceKm: number): number {
  return calculatePricing(price, distanceKm).total;
}

/**
 * Linearly interpolates rider coordinates from restaurant to customer.
 */
export function interpolateCoords(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  fraction: number
): { lat: number; lng: number } {
  const t = Math.max(0, Math.min(1, fraction));
  return {
    lat: Math.round((fromLat + (toLat - fromLat) * t) * 100000) / 100000,
    lng: Math.round((fromLng + (toLng - fromLng) * t) * 100000) / 100000,
  };
}
