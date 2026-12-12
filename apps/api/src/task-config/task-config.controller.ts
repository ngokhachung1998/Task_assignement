import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApproverType, DocumentCategory, FieldType, Prisma, TaskStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsHexColor, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta, RequirePermission } from '../common/decorators';
import { badRequest, conflict, notFound } from '../common/errors';
import { P } from '../common/permissions';
import { PrismaService } from '../prisma/prisma.service';

class FieldDto {
  @IsString() @Matches(/^[a-z][a-z0-9_]*$/, { message: 'Mã trường chỉ gồm chữ thường, số, _' }) fieldKey: string;
  @IsString() @MinLength(1) @MaxLength(100) label: string;
  @IsEnum(FieldType) fieldType: FieldType;
  @IsBoolean() isRequired: boolean;
  @IsOptional() @IsArray() @IsString({ each: true }) options?: string[];
}
class RequiredDocDto {
  @IsEnum(DocumentCategory) category: DocumentCategory;
  @IsString() @MinLength(1) @MaxLength(150) name: string;
  @IsBoolean() isRequired: boolean;
}
class TaskTypeDto {
  @IsString() @Matches(/^[A-Z0-9_]+$/, { message: 'Mã loại chỉ gồm chữ in hoa, số, _' }) code: string;
  @IsString() @MinLength(2) @MaxLength(150) name: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsUUID() workflowId?: string | null;
  @IsBoolean() requiresProgressReport: boolean;
  @IsBoolean() isRecurring: boolean;
  @IsBoolean() allowCustomApprover: boolean;
  @IsBoolean() isActive: boolean;
  @IsArray() @ValidateNested({ each: true }) @Type(() => FieldDto) fields: FieldDto[];
  @IsArray() @ValidateNested({ each: true }) @Type(() => RequiredDocDto) requiredDocuments: RequiredDocDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsInt({ each: true }) reminderDays?: number[];
  @IsOptional() @IsUUID() parentId?: string | null;
  @IsOptional() @IsInt() @Min(0) @Max(9999) sortOrder?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('4', { each: true }) departmentIds?: string[];
}
class PriorityDto {
  @IsString() @Matches(/^[A-Z0-9_]+$/) code: string;
  @IsString() @MinLength(1) @MaxLength(50) name: string;
  @IsHexColor() color: string;
  @IsInt() @Min(0) @Max(100) sortOrder: number;
}
class StatusDto {
  @IsString() @MinLength(1) @MaxLength(50) name: string;
  @IsHexColor() color: string;
}
class StepDto {
  @IsString() @MinLength(1) @MaxLength(100) name: string;
  @IsEnum(ApproverType) approverType: ApproverType;
  @IsOptional() @IsUUID() approverUserId?: string | null;
}
class WorkflowDto {
  @IsString() @MinLength(2) @MaxLength(150) name: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => StepDto) steps: StepDto[];
}

@Controller('config')
export class TaskConfigController {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  // ---------- Loại công việc ----------
  @Get('task-types')
  async taskTypes(@Query('all') all?: string) {
    const types = await this.prisma.taskType.findMany({
      where: all === '1' ? {} : { isActive: true, OR: [{ parentId: null }, { parent: { isActive: true } }] },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        departments: { select: { departmentId: true } },
        children: { where: { isActive: true }, select: { id: true } },
        fields: { orderBy: { sortOrder: 'asc' } },
        requiredDocuments: true,
        workflow: { include: { steps: { orderBy: { stepOrder: 'asc' } } } },
        _count: { select: { tasks: true } },
      },
    });
    const reminders = await this.prisma.reminderSetting.findMany({ where: { scope: 'TASK_TYPE' } });
    const rm = new Map(reminders.map((r) => [r.scopeId, r.offsetsMinutes.map((m) => m / 1440)]));
    // selectable: dùng được khi giao việc (loại chi tiết, hoặc nhóm chưa có loại con đang dùng)
    return types.map(({ departments, children, ...t }) => ({
      ...t,
      departmentIds: departments.map((d) => d.departmentId),
      childCount: children.length,
      selectable: t.isActive && children.length === 0,
      reminderDays: rm.get(t.id) ?? null,
    }));
  }

  /** Kiểm tra cây 2 cấp: nhóm cha phải là nhóm gốc; loại đã có loại con thì không được làm loại con */
  private async checkParent(id: string | null, parentId: string | null | undefined) {
    if (!parentId) return;
    if (parentId === id) throw badRequest('Loại công việc không thể là nhóm cha của chính nó');
    const parent = await this.prisma.taskType.findUnique({ where: { id: parentId } });
    if (!parent) throw badRequest('Không tìm thấy nhóm cha');
    if (parent.parentId) throw badRequest('Chỉ hỗ trợ 2 cấp: nhóm cha phải là nhóm gốc');
    if (id && (await this.prisma.taskType.count({ where: { parentId: id } }))) throw badRequest('Loại này đang có loại con nên không thể chuyển thành loại con');
  }

  private async saveTypeChildren(tx: Prisma.TransactionClient, id: string, dto: TaskTypeDto) {
    const keys = dto.fields.map((f) => f.fieldKey);
    if (new Set(keys).size !== keys.length) throw badRequest('Mã trường bị trùng');
    await tx.taskTypeField.deleteMany({ where: { taskTypeId: id } });
    await tx.taskTypeRequiredDocument.deleteMany({ where: { taskTypeId: id } });
    await tx.taskTypeField.createMany({
      data: dto.fields.map((f, i) => ({ taskTypeId: id, fieldKey: f.fieldKey, label: f.label, fieldType: f.fieldType, isRequired: f.isRequired, options: f.options ?? undefined, sortOrder: i })),
    });
    await tx.taskTypeRequiredDocument.createMany({ data: dto.requiredDocuments.map((d) => ({ taskTypeId: id, ...d })) });
    if (dto.departmentIds) {
      await tx.taskTypeDepartment.deleteMany({ where: { taskTypeId: id } });
      await tx.taskTypeDepartment.createMany({ data: [...new Set(dto.departmentIds)].map((departmentId) => ({ taskTypeId: id, departmentId })) });
    }
    await tx.reminderSetting.deleteMany({ where: { scope: 'TASK_TYPE', scopeId: id } });
    if (dto.reminderDays?.length)
      await tx.reminderSetting.create({ data: { scope: 'TASK_TYPE', scopeId: id, offsetsMinutes: dto.reminderDays.map((d) => d * 1440) } });
  }

  @RequirePermission(P.TASKTYPE_MANAGE)
  @Post('task-types')
  async createType(@Body() dto: TaskTypeDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    await this.checkParent(null, dto.parentId);
    if (await this.prisma.taskType.findUnique({ where: { code: dto.code } })) throw conflict('Mã loại công việc đã tồn tại', 'DUPLICATE');
    const t = await this.prisma.$transaction(async (tx) => {
      const { fields, requiredDocuments, reminderDays, departmentIds, ...rest } = dto;
      const t = await tx.taskType.create({ data: rest });
      await this.saveTypeChildren(tx, t.id, dto);
      return t;
    });
    await this.audit.log({ actorId: u.id, action: 'task_type.create', entityType: 'task_type', entityId: t.id, after: dto, meta });
    return t;
  }

  @RequirePermission(P.TASKTYPE_MANAGE)
  @Put('task-types/:id')
  async updateType(@Param('id', ParseUUIDPipe) id: string, @Body() dto: TaskTypeDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const before = await this.prisma.taskType.findUnique({ where: { id }, include: { fields: true, requiredDocuments: true } });
    if (!before) throw notFound('Không tìm thấy loại công việc');
    if (dto.code !== before.code) throw badRequest('Mã loại công việc không đổi được sau khi tạo (để giữ đúng dữ liệu và báo cáo cũ)');
    await this.checkParent(id, dto.parentId);
    const t = await this.prisma.$transaction(async (tx) => {
      const { fields, requiredDocuments, reminderDays, departmentIds, code, ...rest } = dto;
      const t = await tx.taskType.update({ where: { id }, data: rest });
      await this.saveTypeChildren(tx, id, dto);
      return t;
    });
    await this.audit.log({ actorId: u.id, action: 'task_type.update', entityType: 'task_type', entityId: id, before, after: dto, meta });
    return t;
  }

  @RequirePermission(P.TASKTYPE_MANAGE)
  @Delete('task-types/:id')
  async deleteType(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const n = await this.prisma.task.count({ where: { taskTypeId: id } });
    if (n) throw conflict('Loại công việc đã được sử dụng. Hãy chuyển sang "Ngừng sử dụng" thay vì xóa.', 'IN_USE');
    if (await this.prisma.taskType.count({ where: { parentId: id } })) throw conflict('Nhóm này còn loại con. Hãy xóa hoặc chuyển các loại con trước, hoặc chuyển nhóm sang "Ngừng sử dụng".', 'HAS_CHILDREN');
    await this.prisma.taskType.delete({ where: { id } });
    await this.audit.log({ actorId: u.id, action: 'task_type.delete', entityType: 'task_type', entityId: id, meta });
    return { ok: true };
  }

  // ---------- Mức độ ưu tiên ----------
  @Get('priorities')
  priorities() {
    return this.prisma.priority.findMany({ orderBy: { sortOrder: 'asc' } });
  }

  @RequirePermission(P.TASKTYPE_MANAGE)
  @Post('priorities')
  async createPriority(@Body() dto: PriorityDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const p = await this.prisma.priority.create({ data: dto });
    await this.audit.log({ actorId: u.id, action: 'priority.create', entityType: 'priority', entityId: p.id, after: dto, meta });
    return p;
  }

  @RequirePermission(P.TASKTYPE_MANAGE)
  @Put('priorities/:id')
  async updatePriority(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PriorityDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const p = await this.prisma.priority.update({ where: { id }, data: dto });
    await this.audit.log({ actorId: u.id, action: 'priority.update', entityType: 'priority', entityId: id, after: dto, meta });
    return p;
  }

  @RequirePermission(P.TASKTYPE_MANAGE)
  @Delete('priorities/:id')
  async deletePriority(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    if (await this.prisma.task.count({ where: { priorityId: id } })) throw conflict('Mức ưu tiên đang được sử dụng', 'IN_USE');
    await this.prisma.priority.delete({ where: { id } });
    await this.audit.log({ actorId: u.id, action: 'priority.delete', entityType: 'priority', entityId: id, meta });
    return { ok: true };
  }

  // ---------- Trạng thái (đổi tên hiển thị và màu; luật chuyển trạng thái cố định trong code) ----------
  @Get('statuses')
  statuses() {
    return this.prisma.taskStatusConfig.findMany({ orderBy: { sortOrder: 'asc' } });
  }

  @RequirePermission(P.TASKTYPE_MANAGE)
  @Put('statuses/:code')
  async updateStatus(@Param('code') code: string, @Body() dto: StatusDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    if (!(code in TaskStatus)) throw notFound('Trạng thái không tồn tại');
    const s = await this.prisma.taskStatusConfig.update({ where: { code: code as TaskStatus }, data: dto });
    await this.audit.log({ actorId: u.id, action: 'status.update', entityType: 'task_status', entityId: code, after: dto, meta });
    return s;
  }

  // ---------- Quy trình phê duyệt ----------
  @Get('workflows')
  workflows() {
    return this.prisma.approvalWorkflow.findMany({ include: { steps: { orderBy: { stepOrder: 'asc' } }, _count: { select: { taskTypes: true } } }, orderBy: { name: 'asc' } });
  }

  private validateSteps(steps: StepDto[]) {
    if (!steps.length) throw badRequest('Quy trình phải có ít nhất một bước phê duyệt');
    for (const s of steps) if (s.approverType === 'SPECIFIC_USER' && !s.approverUserId) throw badRequest(`Bước "${s.name}" cần chọn người phê duyệt`);
  }

  @RequirePermission(P.TASKTYPE_MANAGE)
  @Post('workflows')
  async createWorkflow(@Body() dto: WorkflowDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    this.validateSteps(dto.steps);
    const w = await this.prisma.approvalWorkflow.create({
      data: {
        name: dto.name,
        description: dto.description,
        steps: { create: dto.steps.map((s, i) => ({ stepOrder: i + 1, name: s.name, approverType: s.approverType, approverUserId: s.approverType === 'SPECIFIC_USER' ? s.approverUserId : null })) },
      },
    });
    await this.audit.log({ actorId: u.id, action: 'workflow.create', entityType: 'workflow', entityId: w.id, after: dto, meta });
    return w;
  }

  @RequirePermission(P.TASKTYPE_MANAGE)
  @Put('workflows/:id')
  async updateWorkflow(@Param('id', ParseUUIDPipe) id: string, @Body() dto: WorkflowDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    this.validateSteps(dto.steps);
    const w = await this.prisma.$transaction(async (tx) => {
      await tx.approvalWorkflowStep.deleteMany({ where: { workflowId: id } });
      return tx.approvalWorkflow.update({
        where: { id },
        data: {
          name: dto.name,
          description: dto.description,
          steps: { create: dto.steps.map((s, i) => ({ stepOrder: i + 1, name: s.name, approverType: s.approverType, approverUserId: s.approverType === 'SPECIFIC_USER' ? s.approverUserId : null })) },
        },
      });
    });
    await this.audit.log({ actorId: u.id, action: 'workflow.update', entityType: 'workflow', entityId: id, after: dto, meta });
    return w;
  }

  @RequirePermission(P.TASKTYPE_MANAGE)
  @Delete('workflows/:id')
  async deleteWorkflow(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    if (await this.prisma.taskType.count({ where: { workflowId: id } })) throw conflict('Quy trình đang được gán cho loại công việc', 'IN_USE');
    await this.prisma.approvalWorkflow.delete({ where: { id } });
    await this.audit.log({ actorId: u.id, action: 'workflow.delete', entityType: 'workflow', entityId: id, meta });
    return { ok: true };
  }
}
