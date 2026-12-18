import 'reflect-metadata';
import { createLouiAIApp } from './main';
import { PrismaService } from './common/prisma.service';
import { InMemoryPrismaHarness, seedSandboxHarness } from './common/sandbox-harness';

async function bootstrapSandbox() {
  process.env.USE_IN_MEMORY_FALLBACK = 'true';
  process.env.AI_SANDBOX_FALLBACK = 'true';

  const harness = new InMemoryPrismaHarness();
  const seeded = await seedSandboxHarness(harness);

  const app = await createLouiAIApp();
  const prisma = app.get(PrismaService) as any;
  for (const k of Object.keys(harness) as Array<keyof InMemoryPrismaHarness>) {
    Object.defineProperty(prisma, k, { value: (harness as any)[k], writable: true, configurable: true });
  }
  prisma.$transaction = harness.$transaction.bind(harness);
  prisma.isHealthy = harness.isHealthy.bind(harness);

  const port = Number(process.env.PORT || 4000);
  await app.listen(port, '0.0.0.0');
  console.log(`LouiAI Sandbox Core API running on http://localhost:${port}`);
  console.log(`OpenAPI / Swagger UI: http://localhost:${port}/api/docs`);
  console.log(`Seeded Sandbox API Key: ${seeded.sandboxApiKey}`);
  console.log(`Seeded Customer ID: ${seeded.customer1Id} | Checking Account: ${seeded.checkingAccountId}`);
}

bootstrapSandbox().catch((err) => {
  console.error('Failed to start LouiAI Sandbox Core API:', err);
  process.exit(1);
});
