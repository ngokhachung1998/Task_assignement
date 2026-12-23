import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import type { NextFunction, Request, Response } from 'express';

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction) {
  const id = (req.headers['x-request-id'] as string) || randomUUID();
  (req as any).requestId = id;
  res.setHeader('x-request-id', id);
  next();
}

/** Mọi lỗi trả về dạng { code, message, details?, requestId } và được ghi log */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private logger = new Logger('HTTP');
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { requestId?: string; user?: { id: string } }>();
    let status = 500;
    let body: Record<string, unknown> = { code: 'INTERNAL_ERROR', message: 'Đã có lỗi hệ thống, vui lòng thử lại sau' };

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const r = exception.getResponse();
      if (typeof r === 'string') body = { code: 'ERROR', message: r };
      else {
        const obj = r as Record<string, any>;
        if (Array.isArray(obj.message)) body = { code: 'VALIDATION_ERROR', message: 'Dữ liệu không hợp lệ', details: obj.message };
        else body = { code: obj.code ?? (status === 404 ? 'NOT_FOUND' : 'ERROR'), message: obj.message ?? exception.message, details: obj.details };
        if (status === 429) body = { code: 'TOO_MANY_REQUESTS', message: 'Bạn thao tác quá nhanh, vui lòng thử lại sau' };
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        status = 409;
        body = { code: 'DUPLICATE', message: 'Dữ liệu đã tồn tại', details: exception.meta };
      } else if (exception.code === 'P2025') {
        status = 404;
        body = { code: 'NOT_FOUND', message: 'Không tìm thấy dữ liệu' };
      } else if (exception.code === 'P2003') {
        status = 409;
        body = { code: 'IN_USE', message: 'Dữ liệu đang được sử dụng, không thể xóa' };
      }
    }
    if (status >= 500) this.logger.error(`[${req.requestId}] ${req.method} ${req.url}`, (exception as Error)?.stack);
    else if (status !== 401) this.logger.warn(`[${req.requestId}] ${req.method} ${req.url} -> ${status} ${body.code}`);
    res.status(status).json({ ...body, requestId: req.requestId });
  }
}
