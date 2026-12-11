import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { IsArray, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta, RequirePermission } from '../common/decorators';
import { badRequest, conflict, forbidden, notFound } from '../common/errors';
import { P } from '../common/permissions';
import { PrismaService } from '../prisma/prisma.service';

class RoleDto {
  @IsString() @MinLength(2) @MaxLength(30) @Matches(/^[A-Z0-9_]+$/, { message: 'Mã vai trò chỉ gồm chữ in hoa, số và _' }) code: string;
  @IsString() @MinLength(2) @MaxLength(100) name: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsArray() @IsString({ each: true }) permissions: string[];
}

@Controller('roles')
export class RolesController {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  @RequirePermission(P.ROLE_MANAGE, P.USER_MANAGE)
  @Get()
  async list() {
    const roles = await this.prisma.role.findMany({
      orderBy: { code: 'asc' },
      include: { permissions: { include: { permission: true } }, _count: { select: { users: true } } },
    });
    return roles.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description,
      isSystem: r.isSystem,
      userCount: r._count.users,
      permissions: r.permissions.map((p) => p.permission.code),
    }));
  }

  @RequirePermission(P.ROLE_MANAGE, P.USER_MANAGE)
  @Get('permissions')
  permissions() {
    return this.prisma.permission.findMany({ orderBy: [{ module: 'asc' }, { code: 'asc' }] });
  }

  private async permIds(codes: string[]) {
    const perms = await this.prisma.permission.findMany({ where: { code: { in: codes } } });
    if (perms.length !== new Set(codes).size) throw badRequest('Có quyền không hợp lệ');
    return perms.map((p) => p.id);
  }

  @RequirePermission(P.ROLE_MANAGE)
  @Post()
  async create(@Body() dto: RoleDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const ids = await this.permIds(dto.permissions);
    const r = await this.prisma.role.create({
      data: { code: dto.code, name: dto.name, description: dto.description, permissions: { create: ids.map((permissionId) => ({ permissionId })) } },
    });
    await this.audit.log({ actorId: u.id, action: 'role.create', entityType: 'role', entityId: r.id, after: dto, meta });
    return r;
  }

  @RequirePermission(P.ROLE_MANAGE)
  @Put(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RoleDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const role = await this.prisma.role.findUnique({ where: { id }, include: { permissions: { include: { permission: true } } } });
    if (!role) throw notFound('Không tìm thấy vai trò');
    if (role.code === 'ADMIN') throw forbidden('Vai trò Quản trị viên luôn có toàn quyền, không thể sửa');
    const ids = await this.permIds(dto.permissions);
    const r = await this.prisma.$transaction(async (tx) => {
      await tx.rolePermission.deleteMany({ where: { roleId: id } });
      await tx.rolePermission.createMany({ data: ids.map((permissionId) => ({ roleId: id, permissionId })) });
      return tx.role.update({ where: { id }, data: { name: dto.name, description: dto.description, code: role.isSystem ? role.code : dto.code } });
    });
    await this.audit.log({
      actorId: u.id,
      action: 'role.update',
      entityType: 'role',
      entityId: id,
      before: { permissions: role.permissions.map((p) => p.permission.code) },
      after: dto,
      meta,
    });
    return r;
  }

  @RequirePermission(P.ROLE_MANAGE)
  @Delete(':id')
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const role = await this.prisma.role.findUnique({ where: { id }, include: { _count: { select: { users: true } } } });
    if (!role) throw notFound('Không tìm thấy vai trò');
    if (role.isSystem) throw forbidden('Không thể xóa vai trò hệ thống');
    if (role._count.users) throw conflict('Vai trò đang được gán cho người dùng', 'IN_USE');
    await this.prisma.role.delete({ where: { id } });
    await this.audit.log({ actorId: u.id, action: 'role.delete', entityType: 'role', entityId: id, before: role, meta });
    return { ok: true };
  }
}
