import { Controller, Get, Query, Res } from '@nestjs/common';
import { TaskStatus } from '@prisma/client';
import { IsDateString, IsEnum, IsIn, IsOptional, IsUUID } from 'class-validator';
import type { Response } from 'express';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta, RequirePermission } from '../common/decorators';
import { forbidden } from '../common/errors';
import { P } from '../common/permissions';
import { ReportsService } from './reports.service';

class ReportQuery {
  @IsOptional() @IsIn(['day', 'week', 'month', 'quarter', 'year', 'custom']) period?: 'day' | 'week' | 'month' | 'quarter' | 'year' | 'custom';
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @IsIn(['assignedAt', 'dueAt', 'completedAt']) dateField?: 'assignedAt' | 'dueAt' | 'completedAt';
  @IsOptional() @IsUUID() departmentId?: string;
  @IsOptional() @IsUUID() assigneeId?: string;
  @IsOptional() @IsUUID() assignerId?: string;
  @IsOptional() @IsUUID() taskTypeId?: string;
  @IsOptional() @IsEnum(TaskStatus) status?: TaskStatus;
  @IsOptional() @IsUUID() priorityId?: string;
  @IsOptional() @IsIn(['onTime', 'late', 'overdue']) timeliness?: 'onTime' | 'late' | 'overdue';
  @IsOptional() @IsIn(['employee', 'department', 'taskType', 'assigner', 'priority', 'status']) groupBy?: 'employee' | 'department' | 'taskType' | 'assigner' | 'priority' | 'status';
  @IsOptional() @IsIn(['xlsx', 'pdf']) format?: 'xlsx' | 'pdf';
}

class BusinessQuery {
  @IsOptional() @IsIn(['day', 'week', 'month', 'quarter', 'year', 'custom']) period?: 'day' | 'week' | 'month' | 'quarter' | 'year' | 'custom';
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @IsUUID() taskTypeId?: string;
  @IsOptional() @IsUUID() customerId?: string;
}

@Controller('reports')
export class ReportsController {
  constructor(private svc: ReportsService, private audit: AuditService) {}

  @Get('tasks')
  run(@Query() q: ReportQuery, @CurrentUser() u: AuthUser) {
    return this.svc.run(u, q);
  }

  @RequirePermission(P.REPORT_VIEW)
  @Get('workload')
  workload(@CurrentUser() u: AuthUser) {
    return this.svc.workload(u);
  }

  /** Thống kê kinh doanh: hàng hóa đã làm, đang làm, chưa làm */
  @RequirePermission(P.BUSINESS_VIEW)
  @Get('business')
  business(@Query() q: BusinessQuery) {
    return this.svc.business(q);
  }

  @Get('tasks/export')
  async export(@Query() q: ReportQuery, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta, @Res() res: Response) {
    // Nhân viên được xuất báo cáo của chính mình; xuất báo cáo phạm vi rộng cần quyền report.export
    if (u.permissions.has(P.REPORT_VIEW) && !u.permissions.has(P.REPORT_EXPORT)) throw forbidden('Bạn không có quyền xuất báo cáo');
    const stamp = new Date().toISOString().slice(0, 10);
    await this.audit.log({ actorId: u.id, action: 'report.export', entityType: 'report', after: q, meta });
    if (q.format === 'pdf') {
      const buf = await this.svc.pdf(u, q);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="bao-cao-cong-viec-${stamp}.pdf"`);
      return res.send(buf);
    }
    const buf = await this.svc.excel(u, q);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="bao-cao-cong-viec-${stamp}.xlsx"`);
    return res.send(buf);
  }
}
