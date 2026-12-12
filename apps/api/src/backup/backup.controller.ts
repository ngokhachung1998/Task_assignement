import { Controller, Get, Post } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta, RequirePermission } from '../common/decorators';
import { badRequest } from '../common/errors';
import { P } from '../common/permissions';
import { BackupService } from './backup.service';

@Controller('backups')
export class BackupController {
  constructor(private svc: BackupService, private audit: AuditService) {}

  @RequirePermission(P.BACKUP_MANAGE)
  @Get()
  list() {
    return this.svc.list();
  }

  @RequirePermission(P.BACKUP_MANAGE)
  @Post()
  async create(@CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    try {
      const j = await this.svc.create(u.id);
      await this.audit.log({ actorId: u.id, action: 'backup.create', entityType: 'backup', entityId: j.id, meta });
      return { ...j, sizeBytes: j.sizeBytes ? Number(j.sizeBytes) : null };
    } catch (e) {
      throw badRequest(`Sao lưu thất bại: ${(e as Error).message}`, 'BACKUP_FAILED');
    }
  }
}
