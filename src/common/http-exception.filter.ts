import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const status = exception instanceof HttpException
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;
    const body = exception instanceof HttpException ? exception.getResponse() : null;
    const object = typeof body === 'object' && body !== null
      ? body as Record<string, unknown>
      : {};
    const message = typeof object.message === 'string'
      ? object.message
      : typeof body === 'string'
        ? body
        : status >= 500
          ? 'Internal server error'
          : 'Request failed';

    const payload: Record<string, unknown> = { message };
    if (object.errors && typeof object.errors === 'object') payload.errors = object.errors;
    if (Array.isArray(object.contested)) payload.contested = object.contested;

    response.status(status).json(payload);
  }
}
