import menuPhotos from "./menuPhotos.json";

// Illustrative menu photography, independent of prices and dietary checks.
// Each local WebP is a grid of 16 tiles, listed in row order.
const photos = [
  "Masala Dosa",
  "Chettinad Chicken",
  "Rava Upma",
  "Idli Sambar",
  "Medu Vada",
  "Lemon Rice",
  "Veg Manchurian",
  "Kung Pao Chicken",
  "Chilli Paneer",
  "Schezwan Fried Rice",
  "Egg Fried Rice",
  "Veg Hakka Noodles",
  "Paneer Biryani",
  "Egg Biryani",
  "Veg Dum Biryani",
  "Mutton Biryani",
  "Hyderabadi Chicken Biryani",
  "Pav Bhaji",
  "Vada Pav",
  "Pani Puri",
  "Dabeli",
  "Bhel Puri",
  "Chicken Kathi Roll",
  "Sprouts Chaat",
  "Paneer Tikka Salad",
  "Millet Khichdi",
  "Grilled Chicken Bowl",
  "Quinoa Salad",
  "Rasmalai",
  "Fruit Custard",
  "Peanut Chikki",
  "Gulab Jamun",
  "Chocolate Brownie",
  "Jeera Rice",
  "Chole Bhature",
  "Aloo Paratha",
  "Dal Makhani",
  "Rogan Josh",
  "Butter Chicken",
  "Paneer Butter Masala",
  "Kadai Paneer",
  "Veg Thali",
  "Fish Fry",
  "Crab Masala",
  "Prawn Curry",
  "Mysore Masala Dosa",
];

const covers: Record<string, number[]> = {
  "South Indian": [0, 3, 4, 45],
  Chinese: [11, 8, 9, 6],
  Biryani: [12, 14, 16, 13],
  "Street Food": [17, 18, 19, 21],
  Healthy: [24, 25, 26, 27],
  Desserts: [28, 29, 31, 32],
  "North Indian": [34, 36, 38, 39, 41],
  Seafood: [42, 43, 44],
};

export function FoodArt({ name, kitchen, dishId }: {
  name: string;
  kitchen?: string;
  dishId?: string;
}) {
  // Dish IDs distinguish even identical names within one restaurant.
  // Cover IDs point to dishes on that restaurant's own menu.
  const key = dishId ?? kitchen;
  const photo = key && Object.hasOwn(menuPhotos, key)
    ? menuPhotos[key as keyof typeof menuPhotos]
    : undefined;
  if (photo) {
    return (
      <span className="food-art" aria-hidden="true">
        <span
          style={{
            backgroundImage: `url(/genie/menu/${photo}.webp)`,
            backgroundSize: "cover",
            backgroundPosition: "center",
            width: "100%",
            height: "100%",
          }}
        />
      </span>
    );
  }

  // Keep the original artwork for demos and uncatalogued items.
  const options = covers[name];
  const index =
    kitchen && options
      ? options[Number(kitchen.slice(1)) % options.length]
      : photos.indexOf(name.split(" (")[0]);
  if (index == null || index < 0) return null;
  const cell = index % 16;
  return (
    <span className="food-art" aria-hidden="true">
      <span
        style={{
          backgroundImage: `url(/genie/${1 + Math.floor(index / 16)}.webp)`,
          backgroundPosition: `${((cell % 4) * 100) / 3}% ${(Math.floor(cell / 4) * 100) / 3}%`,
        }}
      />
    </span>
  );
}
