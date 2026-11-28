import 'reflect-metadata';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { ValidationError, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/http-exception.filter';

function validationErrors(errors: ValidationError[]) {
  const result: Record<string, string[]> = {};
  for (const error of errors) {
    const messages = Object.values(error.constraints ?? {});
    if (messages.length) result[error.property] = messages;
  }
  return result;
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.useLogger(app.get(Logger));
  app.setGlobalPrefix(process.env.API_PREFIX ?? 'api');

  const uploadDir = resolve(process.env.UPLOAD_DIR ?? './uploads');
  mkdirSync(uploadDir, { recursive: true });
  const express = app.getHttpAdapter().getInstance();
  express.use('/uploads', require('express').static(uploadDir, { maxAge: '1d', fallthrough: false }));

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https:'],
      },
    },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  }));

  const rawOrigins = process.env.CORS_ORIGINS ?? '';
  const origins = rawOrigins
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  app.enableCors({
    origin: (
      requestOrigin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (!requestOrigin) return callback(null, true);
      const normalized = requestOrigin.replace(/\/+$/, '');
      if (
        origins.length === 0 ||
        origins.includes('*') ||
        origins.includes(normalized) ||
        normalized.endsWith('.vercel.app') ||
        normalized.startsWith('http://localhost:')
      ) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: false,
  });

  app.useGlobalPipes(new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    stopAtFirstError: true,
    exceptionFactory: (errors) => {
      const mapped = validationErrors(errors);
      return new (require('@nestjs/common').UnprocessableEntityException)({
        message: 'Validation failed',
        errors: mapped,
      });
    },
  }));
  app.useGlobalFilters(new HttpExceptionFilter());

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Kino XII API')
    .setDescription('API contract for the Kino XII movie ticket frontend')
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, swaggerConfig), {
    swaggerOptions: { persistAuthorization: true },
  });

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, '0.0.0.0');
  app.get(Logger).log(`Kino XII API listening on port ${port}`);
}

void bootstrap();
