import { createHttpAdmissionMiddleware } from './common/security/http-admission';
import { ForbiddenException, Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { ProductionExceptionFilter } from './common/filters/production-exception.filter';
import {
  assertRuntimeCryptoKeys,
  assertRuntimeStartupConfiguration,
  resolveBcryptCost,
} from './config/runtime-environment';

function resolveCorsOrigins(): string[] {
  const configured = (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (process.env.NODE_ENV === 'production' && configured.length === 0) {
    throw new Error('CORS_ORIGINS obrigatório em produção');
  }

  return configured.length > 0
    ? configured
    : ['http://localhost:3000', 'http://localhost:5173'];
}

function resolveTrustProxyHops(): number {
  const raw = (process.env.TRUST_PROXY_HOPS ?? '0').trim();
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 10) {
    throw new Error('TRUST_PROXY_HOPS deve ser inteiro entre 0 e 10');
  }
  return value;
}

async function bootstrap() {
  const runtimeIdentity = assertRuntimeStartupConfiguration();
  assertRuntimeCryptoKeys();
  const bcryptCost = resolveBcryptCost();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    rawBody: true, // Required for exact-byte Stripe signature verification.
  });

  const trustProxyHops = resolveTrustProxyHops();
  if (trustProxyHops > 0) app.set('trust proxy', trustProxyHops);

  app.enableShutdownHooks();
  app.setGlobalPrefix('api/v1');
  app.use(helmet());
  app.use(createHttpAdmissionMiddleware());
  app.useBodyParser('json', { limit: '1mb' });
  app.useBodyParser('urlencoded', { limit: '256kb', extended: true });

  const allowedOrigins = new Set(resolveCorsOrigins());
  app.enableCors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      // Rejected origins are a client error, not a server fault: answer 403
      // instead of surfacing a generic 500 in logs and alerting.
      callback(new ForbiddenException('Origin not allowed by CORS'), false);
    },
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id'],
    maxAge: 600,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
    }),
  );

  if (process.env.NODE_ENV === 'production') {
    app.useGlobalFilters(new ProductionExceptionFilter());
  }

  const port = process.env.PORT || 3333;
  await app.listen(port, '0.0.0.0');
  new Logger('Bootstrap').log(
    JSON.stringify({
      event: 'service_started',
      service: 'gym-saas-backend',
      port: Number(port),
      environment: runtimeIdentity.nodeEnvironment,
      runtimeEnvironment: runtimeIdentity.runtimeEnvironment,
      buildSha: runtimeIdentity.buildSha,
      releaseVersion: runtimeIdentity.releaseVersion,
      bcryptCost,
    }),
  );
}

bootstrap();
