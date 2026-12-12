import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEmail, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta } from '../common/decorators';
import { badRequest, conflict, forbidden, notFound } from '../common/errors';
import { P } from '../common/permissions';
import { ScopeService } from '../common/scope.service';
import { PrismaService } from '../prisma/prisma.service';
import { OrdersService, suggestCode } from './orders.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

export class CustomerDto {
  /** Mã viết tắt dùng trong tên đơn (bỏ trống thì tự tạo từ tên) */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() || undefined : value))
  @IsString() @Matches(/^[A-Z0-9][A-Z0-9_.-]{0,19}$/, { message: 'Mã viết tắt gồm chữ in hoa không dấu, số (tối đa 20 ký tự), ví dụ HTV' })
  code?: string;
  @Transform(trim) @IsString() @MinLength(2, { message: 'Vui lòng nhập tên khách hàng' }) @MaxLength(200) name: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(150) representative?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(500) address?: string | null;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(30) taxCode?: string | null;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((o) => o.email !== null) @IsEmail({}, { message: 'Email không hợp lệ' }) email?: string | null;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((o) => o.defaultTaskTypeId !== null) @IsUUID() defaultTaskTypeId?: string | null;
  @IsOptional() @Transform(emptyToNull) @ValidateIf((o) => o.defaultOwnerId !== null) @IsUUID() defaultOwnerId?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true }) defaultCollaboratorIds?: string[];
  @IsOptional() @IsBoolean() isActive?: boolean;
}

class AssignDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsUUID('all', { each: true }) taskIds: string[];
  @ValidateIf((o) => o.customerId !== null) @IsUUID() customerId: string | null;
}

class CreateAndAssignDto extends CustomerDto {
  @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) taskIds: string[];
}

@Controller('customers')
export class CustomersController {
  constructor(private prisma: PrismaService, private orders: OrdersService, private audit: AuditService, private scope: ScopeService) {}

  private canManage(u: AuthUser) {
    return u.permissions.has(P.TASKTYPE_MANAGE) || u.permissions.has(P.TASK_EDIT_ANY);
  }

  /** Danh mục khách hàng kèm số đơn theo giai đoạn (đếm trong phạm vi công việc người dùng được xem) */
  @Get()
  async list(@CurrentUser() u: AuthUser, @Query('all') all?: string) {
    const customers = await this.prisma.customer.findMany({
      where: all === '1' ? {} : { isActive: true },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      include: { defaultTaskType: { select: { id: true, name: true } }, defaultOwner: { select: { id: true, fullName: true } } },
    });
    const scopeWhere = await this.scope.taskWhere(u);
    const counts = await this.prisma.task.groupBy({
      by: ['customerId', 'orderStage'],
      where: { AND: [scopeWhere, { customerId: { not: null }, status: { not: 'CANCELLED' } }] },
      _count: { _all: true },
    });
    const m = new Map<string, Record<string, number>>();
    for (const c of counts) {
      const k = c.customerId!;
      if (!m.has(k)) m.set(k, { PRODUCTION: 0, AWAITING_INVOICE: 0, INVOICED: 0 });
      if (c.orderStage) m.get(k)![c.orderStage] += c._count._all;
    }
    return customers.map((c) => ({ ...c, orders: m.get(c.id) ?? { PRODUCTION: 0, AWAITING_INVOICE: 0, INVOICED: 0 } }));
  }

  @Get('suggestions')
  suggestions(@CurrentUser() u: AuthUser) {
    return this.orders.suggestions(u);
  }

  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    const c = await this.prisma.customer.findUnique({ where: { id }, include: { defaultTaskType: { select: { id: true, name: true } }, defaultOwner: { select: { id: true, fullName: true } } } });
    if (!c) throw notFound('Không tìm thấy khách hàng');
    return c;
  }

  private async validate(dto: CustomerDto) {
    if (dto.defaultTaskTypeId && !(await this.prisma.taskType.findUnique({ where: { id: dto.defaultTaskTypeId } }))) throw badRequest('Loại công việc không tồn tại');
    const people = [...(dto.defaultOwnerId ? [dto.defaultOwnerId] : []), ...(dto.defaultCollaboratorIds ?? [])];
    if (people.length && (await this.prisma.user.count({ where: { id: { in: people } } })) !== new Set(people).size) throw badRequest('Có người phụ trách không tồn tại');
    if (dto.defaultCollaboratorIds) dto.defaultCollaboratorIds = [...new Set(dto.defaultCollaboratorIds)].filter((x) => x !== dto.defaultOwnerId);
  }

  private async assertCodeFree(code: string, exceptId?: string) {
    const e = await this.prisma.customer.findUnique({ where: { code } });
    if (e && e.id !== exceptId) throw conflict(`Mã "${code}" đã dùng cho khách hàng ${e.name}`, 'DUPLICATE_CODE');
  }

  @Post()
  async create(@Body() dto: CustomerDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    if (!u.permissions.has(P.TASK_CREATE) && !this.canManage(u)) throw forbidden('Bạn không có quyền thêm khách hàng');
    await this.validate(dto);
    if (dto.code) await this.assertCodeFree(dto.code);
    const code = dto.code ?? (await this.orders.uniqueCode(suggestCode(dto.name) || 'KH'));
    const c = await this.prisma.customer.create({ data: { ...dto, code, createdBy: u.id } });
    await this.audit.log({ actorId: u.id, action: 'customer.create', entityType: 'customer', entityId: c.id, after: dto, meta });
    return c;
  }

  /** Tạo khách hàng mới từ gợi ý và gán luôn cho các công việc cũ */
  @Post('create-and-assign')
  async createAndAssign(@Body() dto: CreateAndAssignDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const { taskIds, ...rest } = dto;
    const c = await this.create(rest as CustomerDto, u, meta);
    const r = taskIds.length ? await this.orders.assignCustomer(u, taskIds, c.id, meta) : { updated: 0 };
    return { customer: c, ...r };
  }

  @Put(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CustomerDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const before = await this.prisma.customer.findUnique({ where: { id } });
    if (!before) throw notFound('Không tìm thấy khách hàng');
    if (!this.canManage(u) && before.createdBy !== u.id) throw forbidden('Chỉ người tạo hoặc người quản lý cấu hình được sửa khách hàng');
    await this.validate(dto);
    if (dto.code) await this.assertCodeFree(dto.code, id);
    const c = await this.prisma.customer.update({ where: { id }, data: dto });
    await this.audit.log({ actorId: u.id, action: 'customer.update', entityType: 'customer', entityId: id, before, after: dto, meta });
    return c;
  }

  @Delete(':id')
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    if (!this.canManage(u)) throw forbidden('Bạn không có quyền xóa khách hàng');
    if (await this.prisma.task.count({ where: { customerId: id } })) throw conflict('Khách hàng đã có đơn hàng. Hãy chuyển sang "Ngừng sử dụng" thay vì xóa.', 'IN_USE');
    await this.prisma.customer.delete({ where: { id } });
    await this.audit.log({ actorId: u.id, action: 'customer.delete', entityType: 'customer', entityId: id, meta });
    return { ok: true };
  }

  /** Gán khách hàng cho nhiều công việc cũ (customerId null để bỏ gán) */
  @Post('assign') @HttpCode(200)
  assign(@Body() dto: AssignDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    return this.orders.assignCustomer(u, dto.taskIds, dto.customerId, meta);
  }
}
