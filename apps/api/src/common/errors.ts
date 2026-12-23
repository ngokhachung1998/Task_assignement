import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';

export const notFound = (what = 'Không tìm thấy dữ liệu') => new NotFoundException({ code: 'NOT_FOUND', message: what });
export const forbidden = (msg = 'Bạn không có quyền thực hiện thao tác này') => new ForbiddenException({ code: 'FORBIDDEN', message: msg });
export const badRequest = (msg: string, code = 'BAD_REQUEST') => new BadRequestException({ code, message: msg });
export const conflict = (msg: string, code = 'CONFLICT') => new ConflictException({ code, message: msg });
