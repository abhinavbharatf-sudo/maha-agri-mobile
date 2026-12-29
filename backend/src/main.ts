// ============================================================================
// MAHA-AGRI Government Digital Operations Platform
// NestJS Enterprise Entry Point with OpenAPI Swagger Specification
// ============================================================================

import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/all-exceptions.filter';
import { assertBackendTurnstileDeploymentSafety } from './common/turnstile-config';
import {
  createRateLimitMiddleware,
  isOriginAllowed,
  securityHeadersMiddleware,
} from './common/http-security';

async function bootstrap() {
  assertBackendTurnstileDeploymentSafety(process.env);
  const app = await NestFactory.create(AppModule, { rawBody: true });
  const expressApp = app.getHttpAdapter().getInstance();
  expressApp.disable('x-powered-by');
  if (process.env.TRUST_PROXY === 'true') {
    expressApp.set('trust proxy', 1);
  }

  app.use(securityHeadersMiddleware);
  app.use(createRateLimitMiddleware());

  // Enable strict allowlisted CORS for verified frontend domains & local/tunnel QA
  app.enableCors({
    origin: (origin, callback) => {
      if (isOriginAllowed(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Origin not allowed by CORS policy'), false);
      }
    },
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    allowedHeaders: 'Content-Type,Authorization,apikey,x-client-info,x-webhook-signature,x-webhook-timestamp,x-razorpay-signature',
    credentials: true,
  });

  app.useGlobalFilters(new AllExceptionsFilter());

  // Global Request Validation Pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );

  const port = process.env.PORT || 4000;
  const server = await app.listen(port);
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  console.log(`MAHA-AGRI NestJS Enterprise Engine running on port ${port}`);
}

bootstrap();
