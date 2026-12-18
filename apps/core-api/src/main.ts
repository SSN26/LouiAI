import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WsAdapter } from '@nestjs/platform-ws';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';

export async function createLouiAIApp() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.use(helmet());
  app.enableCors({
    origin: process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(',') : true,
    credentials: true,
  });
  app.useWebSocketAdapter(new WsAdapter(app));
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const swaggerConfig = new DocumentBuilder()
    .setTitle('LouiAI — Intelligent Banking-as-a-Service (iBaaS) API')
    .setDescription(
      'Multi-tenant institutional APIs for Account Intelligence, Payment Orchestration, NVIDIA NeMo/NIM Banking Agents, NVIDIA Riva Multilingual Voice, Fraud Risk & Financial Insights.',
    )
    .setVersion('1.0.0')
    .addBearerAuth()
    .addApiKey({ type: 'apiKey', name: 'X-API-Key', in: 'header' }, 'api-key')
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document, {
    jsonDocumentUrl: 'api/openapi.json',
  });

  return app;
}

async function bootstrap() {
  const app = await createLouiAIApp();
  const port = Number(process.env.PORT || 4000);
  await app.listen(port, '0.0.0.0');
  console.log(`LouiAI Core API listening on http://0.0.0.0:${port}`);
  console.log(`OpenAPI / Swagger UI: http://localhost:${port}/api/docs`);
}

if (require.main === module) {
  bootstrap().catch((err) => {
    console.error('Failed to start LouiAI Core API:', err);
    process.exit(1);
  });
}
