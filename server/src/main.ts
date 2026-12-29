import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './blocks';
import { ErrorsFilter } from './common/errors.filter';

export async function createApp() {
  const app = await NestFactory.create(AppModule, { logger: process.env.NODE_ENV === 'test' ? ['error'] : ['log', 'warn', 'error'] });
  app.useGlobalFilters(new ErrorsFilter());
  app.enableShutdownHooks();
  // Описание API (часть 15): http://localhost:3010/api/docs
  SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('Заселение гостей').build()));
  return app;
}

if (process.env.NODE_ENV !== 'test') {
  createApp().then((app) => app.listen(Number(process.env.PORT ?? 3011)));
}
