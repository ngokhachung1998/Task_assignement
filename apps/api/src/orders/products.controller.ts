import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta, RequirePermission } from '../common/decorators';
import { badRequest, notFound } from '../common/errors';
import { P } from '../common/permissions';
import { PrismaService } from '../prisma/prisma.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const emptyToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

class ProductDto {
  @Transform(trim) @IsString() @MinLength(1, { message: 'Vui lòng nhập tên hàng hóa' }) @MaxLength(200) name: string;
  @IsOptional() @Transform(emptyToNull) @IsString() @MaxLength(100) model?: string | null;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(30) unit?: string;
  /** Có giá trị: đây là phụ kiện của hàng chính parentId */
  @IsOptional() @Transform(emptyToNull) @ValidateIf((o) => o.parentId !== null) @IsUUID() parentId?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) taskTypeIds?: string[];
  @IsOptional() @IsInt() @Min(0) @Max(100000) sortOrder?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

const order = [{ sortOrder: 'asc' as const }, { name: 'asc' as const }];

/** Danh mục hàng hóa: hàng chính và phụ kiện đi kèm, hiện khi giao việc theo loại công việc */
@Controller('products')
export class ProductsController {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  /** ?taskTypeId=… : hàng chính đang dùng của loại công việc đó (kèm phụ kiện); ?all=1 : toàn bộ để cấu hình */
  @Get()
  list(@Query('taskTypeId') taskTypeId?: string, @Query('all') all?: string) {
    const active = all === '1' ? {} : { isActive: true };
    return this.prisma.product.findMany({
      where: { parentId: null, ...active, ...(taskTypeId ? { taskTypeIds: { has: taskTypeId } } : {}) },
      orderBy: order,
      include: { accessories: { where: active, orderBy: order } },
    });
  }

  private async validate(dto: ProductDto, id?: string) {
    if (dto.parentId) {
      if (dto.parentId === id) throw badRequest('Hàng hóa không thể là phụ kiện của chính nó');
      const p = await this.prisma.product.findUnique({ where: { id: dto.parentId } });
      if (!p || p.parentId) throw badRequest('Hàng chính không hợp lệ');
      if (id && (await this.prisma.product.count({ where: { parentId: id } }))) throw badRequest('Hàng chính đang có phụ kiện, không chuyển thành phụ kiện được');
      dto.taskTypeIds = [];
    }
    if (dto.taskTypeIds?.length && (await this.prisma.taskType.count({ where: { id: { in: dto.taskTypeIds } } })) !== new Set(dto.taskTypeIds).size)
      throw badRequest('Loại công việc không tồn tại');
  }

  @RequirePermission(P.TASKTYPE_MANAGE)
  @Post()
  async create(@Body() dto: ProductDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    await this.validate(dto);
    const p = await this.prisma.product.create({ data: { ...dto, unit: dto.unit || 'Cái' } });
    await this.audit.log({ actorId: u.id, action: 'product.create', entityType: 'product', entityId: p.id, after: dto, meta });
    return p;
  }

  @RequirePermission(P.TASKTYPE_MANAGE)
  @Put(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ProductDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const before = await this.prisma.product.findUnique({ where: { id } });
    if (!before) throw notFound('Không tìm thấy hàng hóa');
    await this.validate(dto, id);
    const p = await this.prisma.product.update({ where: { id }, data: { ...dto, unit: dto.unit || before.unit } });
    await this.audit.log({ actorId: u.id, action: 'product.update', entityType: 'product', entityId: id, before, after: dto, meta });
    return p;
  }

  /** Xóa khỏi danh mục; công việc đã giao vẫn giữ tên hàng hóa đã khai báo */
  @RequirePermission(P.TASKTYPE_MANAGE)
  @Delete(':id')
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const p = await this.prisma.product.findUnique({ where: { id } });
    if (!p) throw notFound('Không tìm thấy hàng hóa');
    await this.prisma.product.delete({ where: { id } });
    await this.audit.log({ actorId: u.id, action: 'product.delete', entityType: 'product', entityId: id, before: p, meta });
    return { ok: true };
  }
}
