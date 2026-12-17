import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';
import { installAuthorizaInternalKey } from './common/authoriza-internal-key';
import * as express from 'express';
import { DataSource } from 'typeorm';
import { Client } from 'pg';
import { ALLOWED_EXTENSIONS, isLocalStorage, localStorageDir } from './cloudinary/local-storage';

async function bootstrap() {
  // Toda llamada a Authoriza lleva la clave interna (Authoriza exige sesión o clave).
  installAuthorizaInternalKey();
  // Crear schema manufacturing antes de inicializar la app
  try {
    const client = new Client({
      host: process.env.DB_HOST,
      port: +process.env.DB_PORT,
      database: process.env.DB_NAME,
      user: process.env.DB_USERNAME,
      password: process.env.DB_PASSWORD,
      ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false },
    });
    
    await client.connect();
    await client.query('CREATE SCHEMA IF NOT EXISTS manufacturing');
    await client.end();
  } catch (error) {
    console.error('Error creando schema manufacturing:', error.message);
  }

  const app = await NestFactory.create(AppModule, {
    logger: ['log', 'error', 'warn'],
  });

  // CORS: en producción detrás de nginx se desactiva (DISABLE_CORS=true) para que
  // sea nginx quien gestione los headers CORS y evitar cabeceras duplicadas.
  if (process.env.DISABLE_CORS !== 'true') {
    app.enableCors({
      origin: [
        'http://localhost:4200',
        'http://localhost:4201',
        'https://app.cyclonet.com.co',
        'https://cyclonet.com.co',
        'https://www.cyclonet.com.co',
      ],
      methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization', 'x-tenant-id'],
    });
  }

  // Aumentar límite de payload para imágenes
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ limit: '10mb', extended: true }));

  // On-premise (STORAGE_DRIVER=local): las imágenes subidas se sirven desde disco.
  if (isLocalStorage()) {
    const allowed = new RegExp(`\\.(${ALLOWED_EXTENSIONS.join('|')})$`, 'i');
    app.use('/api/files', (req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (!allowed.test(req.path)) return res.status(404).end();
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      next();
    }, express.static(localStorageDir(), { dotfiles: 'deny', index: false, fallthrough: false }));
    console.log(`Almacenamiento local de archivos en ${localStorageDir()}`);
  }

  app.setGlobalPrefix('api');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );

  const port = process.env.APP_PORT || 3000;
  await app.listen(port);
  console.log(`Backend_Inout corriendo en el puerto ${port}`);

  // Manejo de señales de terminación
  process.on('SIGTERM', async () => {
    console.log('SIGTERM recibido, cerrando servidor...');
    await app.close();
    process.exit(0);
  });

  process.on('SIGINT', async () => {
    console.log('SIGINT recibido, cerrando servidor...');
    await app.close();
    process.exit(0);
  });
}

bootstrap();
