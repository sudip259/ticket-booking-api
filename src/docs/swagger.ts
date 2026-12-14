import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

export function setupSwagger(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('Ticket Booking API')
    .setDescription(
      'Concert ticket booking API. PostgreSQL is authoritative for inventory and idempotency.',
    )
    .setVersion('1.0.0')
    .addTag('Tickets')
    .addTag('Bookings')
    .addTag('Health')
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api-docs', app, document, {
    jsonDocumentUrl: 'api-docs-json',
    swaggerOptions: {
      syntaxHighlight: false,
    },
  });
}
