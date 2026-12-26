import { seedDatabase } from "./index";

async function main() {
  const reset = process.argv.includes("--reset");
  console.log(reset ? "Resetting and seeding Twiggy Genie database..." : "Seeding Twiggy Genie database...");
  await seedDatabase({ reset, full: true });
  console.log("Seed complete: 120 restaurants, 3,000 dishes, and demo accounts ready.");
  process.exit(0);
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
