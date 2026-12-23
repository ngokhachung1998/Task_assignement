import { Controller, Get, Query } from '@nestjs/common';
import { IsDateString, IsOptional } from 'class-validator';
import { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators';
import { badRequest } from '../common/errors';
import { DashboardService } from './dashboard.service';

class RangeQuery {
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() mine?: string;
}

@Controller('dashboard')
export class DashboardController {
  constructor(private svc: DashboardService) {}

  /** Tổng quan theo phạm vi: Admin xem toàn hệ thống, Manager xem phạm vi quản lý, Nhân viên xem công việc mình tham gia */
  @Get('overview')
  overview(@Query() q: RangeQuery, @CurrentUser() u: AuthUser) {
    return this.svc.overview(u, { from: q.from ? new Date(q.from) : undefined, to: q.to ? new Date(q.to) : undefined });
  }

  @Get('personal')
  personal(@CurrentUser() u: AuthUser) {
    return this.svc.personal(u);
  }

  @Get('calendar')
  calendar(@Query() q: RangeQuery, @CurrentUser() u: AuthUser) {
    if (!q.from || !q.to) throw badRequest('Thiếu khoảng thời gian');
    const from = new Date(q.from);
    const to = new Date(q.to);
    if (to.getTime() - from.getTime() > 120 * 86400000) throw badRequest('Khoảng thời gian tối đa 120 ngày');
    return this.svc.calendar(u, from, to, q.mine !== '0');
  }
}
