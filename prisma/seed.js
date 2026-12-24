const { PrismaClient } = require("@prisma/client");

function getDatabaseUrl() {
  const url = process.env.DATABASE_URL;
  if (!url) return undefined;
  if (url.includes("pooler.supabase.com") && !url.includes("pgbouncer=true")) {
    return `${url}${url.includes("?") ? "&" : "?"}pgbouncer=true`;
  }
  return url;
}

const prisma = new PrismaClient({
  datasources: { db: { url: getDatabaseUrl() } },
});

async function main() {
  console.log("Seeding IV4N6Hub defaults (non-destructive)...");

  // 1. Ensure default AppConfig exists without overwriting user currency/key/password
  await prisma.appConfig.upsert({
    where: { id: "default" },
    update: {},
    create: {
      id: "default",
      defaultCurrency: "MYR",
      theme: "dark",
    },
  });

  // 2. Ensure default Category Budgets exist without overwriting customized limits
  const budgets = [
    { category: "Food & Dining", monthlyLimit: 600, color: "#f97316", icon: "Utensils" },
    { category: "Transport & Fuel", monthlyLimit: 350, color: "#06b6d4", icon: "Car" },
    { category: "Shopping & Groceries", monthlyLimit: 500, color: "#8b5cf6", icon: "ShoppingBag" },
    { category: "Bills & Utilities", monthlyLimit: 300, color: "#ef4444", icon: "Zap" },
    { category: "Entertainment & Leisure", monthlyLimit: 250, color: "#ec4899", icon: "Film" },
    { category: "Gambling & Lottery", monthlyLimit: 200, color: "#d97706", icon: "Dices" },
    { category: "Healthcare & Medical", monthlyLimit: 150, color: "#10b981", icon: "HeartPulse" },
    { category: "Housing & Rent", monthlyLimit: 1200, color: "#3b82f6", icon: "Home" },
    { category: "Investments & Savings", monthlyLimit: 800, color: "#14b8a6", icon: "PiggyBank" },
    { category: "Travel & Holiday", monthlyLimit: 400, color: "#eab308", icon: "Plane" },
    { category: "Education", monthlyLimit: 200, color: "#6366f1", icon: "GraduationCap" },
    { category: "Other", monthlyLimit: 150, color: "#94a3b8", icon: "MoreHorizontal" },
  ];

  for (const b of budgets) {
    await prisma.categoryBudget.upsert({
      where: { category: b.category },
      update: {},
      create: b,
    });
  }

  console.log("Seed completed cleanly.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
