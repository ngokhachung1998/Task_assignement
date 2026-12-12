import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { AccountStatus, EmploymentStatus, Prisma } from '@prisma/client';
import { IsArray, IsEmail, IsEnum, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { assertStrongPassword, hashPassword, tempPassword } from '../auth/password';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta, RequirePermission } from '../common/decorators';
import { badRequest, forbidden, notFound } from '../common/errors';
import { PageQuery, paged } from '../common/pagination';
import { P } from '../common/permissions';
import { ScopeService } from '../common/scope.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { PrismaService } from '../prisma/prisma.service';

class UserQuery extends PageQuery {
  @IsOptional() @IsUUID() departmentId?: string;
  @IsOptional() @IsEnum(AccountStatus) accountStatus?: AccountStatus;
  @IsOptional() @IsEnum(EmploymentStatus) employmentStatus?: EmploymentStatus;
  @IsOptional() @IsString() role?: string;
}
class CreateUserDto {
  @IsString() @MinLength(3) @MaxLength(50) @Matches(/^[a-zA-Z0-9._-]+$/, { message: 'Tên đăng nhập chỉ gồm chữ, số, dấu chấm, gạch' }) username: string;
  @IsString() @MinLength(2) @MaxLength(150) fullName: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @MaxLength(20) phone?: string;
  @IsOptional() @IsUUID() departmentId?: string;
  @IsOptional() @IsUUID() positionId?: string;
  @IsOptional() @IsUUID() managerId?: string;
  @IsOptional() @IsString() password?: string;
  @IsArray() @IsString({ each: true }) roles: string[];
}
class UpdateUserDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(150) fullName?: string;
  @IsOptional() @IsEmail() email?: string | null;
  @IsOptional() @IsString() @MaxLength(20) phone?: string | null;
  @IsOptional() @IsUUID() departmentId?: string | null;
  @IsOptional() @IsUUID() positionId?: string | null;
  @IsOptional() @IsUUID() managerId?: string | null;
  @IsOptional() @IsEnum(EmploymentStatus) employmentStatus?: EmploymentStatus;
  @IsOptional() @IsArray() @IsString({ each: true }) roles?: string[];
}
class StatusDto {
  @IsEnum(AccountStatus) accountStatus: AccountStatus;
}
class ProfileDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(150) fullName?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @MaxLength(20) phone?: string;
}

const publicSelect = {
  id: true,
  username: true,
  fullName: true,
  email: true,
  phone: true,
  accountStatus: true,
  employmentStatus: true,
  lastLoginAt: true,
  lastSeenAt: true,
  createdAt: true,
  department: { select: { id: true, name: true } },
  position: { select: { id: true, name: true } },
  manager: { select: { id: true, fullName: true } },
  roles: { select: { role: { select: { code: true, name: true } } } },
} satisfies Prisma.UserSelect;

@Controller('users')
export class UsersController {
  constructor(private prisma: PrismaService, private audit: AuditService, private scope: ScopeService, private gateway: NotificationsGateway) {}

  private async resolveRoles(codes: string[]) {
    const roles = await this.prisma.role.findMany({ where: { code: { in: codes } } });
    if (roles.length !== codes.length) throw badRequest('Vai trò không hợp lệ');
    if (!roles.length) throw badRequest('Người dùng phải có ít nhất một vai trò');
    return roles;
  }

  @RequirePermission(P.USER_MANAGE)
  @Get()
  async list(@Query() q: UserQuery) {
    const where: Prisma.UserWhereInput = {
      ...(q.departmentId ? { departmentId: q.departmentId } : {}),
      ...(q.accountStatus ? { accountStatus: q.accountStatus } : {}),
      ...(q.employmentStatus ? { employmentStatus: q.employmentStatus } : {}),
      ...(q.role ? { roles: { some: { role: { code: q.role } } } } : {}),
      ...(q.search
        ? { OR: [{ fullName: { contains: q.search, mode: 'insensitive' } }, { username: { contains: q.search, mode: 'insensitive' } }, { email: { contains: q.search, mode: 'insensitive' } }] }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({ where, select: publicSelect, orderBy: { fullName: 'asc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.prisma.user.count({ where }),
    ]);
    return paged(items, total, q);
  }

  /** Danh bạ rút gọn cho mọi người dùng (chọn người phối hợp, giám sát, phê duyệt) */
  @Get('directory')
  directory(@Query('search') search?: string) {
    return this.prisma.user.findMany({
      where: {
        accountStatus: 'ACTIVE',
        employmentStatus: 'WORKING',
        ...(search ? { OR: [{ fullName: { contains: search, mode: 'insensitive' } }, { username: { contains: search, mode: 'insensitive' } }] } : {}),
      },
      select: { id: true, fullName: true, username: true, department: { select: { id: true, name: true } }, position: { select: { name: true } } },
      orderBy: { fullName: 'asc' },
      take: 500,
    });
  }

  /** Những người mà người dùng hiện tại được giao việc */
  @Get('assignable')
  async assignable(@CurrentUser() u: AuthUser) {
    const ids = await this.scope.assignableUserIds(u);
    if (Array.isArray(ids) && !ids.length) return [];
    return this.prisma.user.findMany({
      where: { accountStatus: 'ACTIVE', employmentStatus: 'WORKING', ...(ids === 'all' ? {} : { id: { in: ids } }) },
      select: { id: true, fullName: true, username: true, department: { select: { id: true, name: true } }, position: { select: { name: true } } },
      orderBy: { fullName: 'asc' },
    });
  }

  @Put('me/profile')
  async updateProfile(@Body() dto: ProfileDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const before = await this.prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { fullName: true, email: true, phone: true } });
    const r = await this.prisma.user.update({ where: { id: u.id }, data: dto, select: publicSelect });
    await this.audit.log({ actorId: u.id, action: 'user.update_profile', entityType: 'user', entityId: u.id, before, after: dto, meta });
    return r;
  }

  @RequirePermission(P.USER_MANAGE)
  @Get('password-reset-requests')
  resetRequests() {
    return this.prisma.passwordResetRequest.findMany({ where: { handledAt: null }, orderBy: { createdAt: 'desc' }, take: 100 });
  }

  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    if (!u.permissions.has(P.USER_MANAGE) && id !== u.id) {
      const s = await this.scope.scopeOf(u);
      if (!s.userIds.includes(id)) throw notFound('Không tìm thấy người dùng');
    }
    const user = await this.prisma.user.findUnique({ where: { id }, select: publicSelect });
    if (!user) throw notFound('Không tìm thấy người dùng');
    return user;
  }

  @RequirePermission(P.USER_MANAGE)
  @Post()
  async create(@Body() dto: CreateUserDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const roles = await this.resolveRoles(dto.roles);
    const password = dto.password || tempPassword();
    assertStrongPassword(password);
    const user = await this.prisma.user.create({
      data: {
        username: dto.username.toLowerCase(),
        fullName: dto.fullName,
        email: dto.email?.toLowerCase() || null,
        phone: dto.phone,
        departmentId: dto.departmentId,
        positionId: dto.positionId,
        managerId: dto.managerId,
        passwordHash: await hashPassword(password),
        mustChangePassword: true,
        roles: { create: roles.map((r) => ({ roleId: r.id })) },
      },
      select: publicSelect,
    });
    await this.audit.log({ actorId: u.id, action: 'user.create', entityType: 'user', entityId: user.id, after: { ...dto, password: undefined }, meta });
    return { user, temporaryPassword: dto.password ? undefined : password };
  }

  @RequirePermission(P.USER_MANAGE)
  @Put(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateUserDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const before = await this.prisma.user.findUnique({ where: { id }, select: publicSelect });
    if (!before) throw notFound('Không tìm thấy người dùng');
    if (dto.managerId === id) throw badRequest('Không thể chọn chính mình làm cấp quản lý');
    const { roles: roleCodes, ...rest } = dto;
    if (roleCodes && id === u.id && !roleCodes.includes('ADMIN') && u.roles.includes('ADMIN'))
      throw badRequest('Không thể tự gỡ vai trò quản trị của chính mình');
    const user = await this.prisma.$transaction(async (tx) => {
      if (roleCodes) {
        const roles = await this.resolveRoles(roleCodes);
        await tx.userRole.deleteMany({ where: { userId: id } });
        await tx.userRole.createMany({ data: roles.map((r) => ({ userId: id, roleId: r.id })) });
      }
      const data: Prisma.UserUncheckedUpdateInput = { ...rest, email: rest.email === undefined ? undefined : rest.email?.toLowerCase() || null };
      if (rest.employmentStatus === 'RESIGNED') data.accountStatus = 'INACTIVE';
      return tx.user.update({ where: { id }, data, select: publicSelect });
    });
    if (dto.employmentStatus === 'RESIGNED') await this.prisma.userSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit.log({ actorId: u.id, action: 'user.update', entityType: 'user', entityId: id, before, after: dto, meta });
    return user;
  }

  @RequirePermission(P.USER_MANAGE)
  @Post(':id/status')
  @HttpCode(200)
  async setStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: StatusDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    if (id === u.id) throw forbidden('Không thể thay đổi trạng thái tài khoản của chính mình');
    const before = await this.prisma.user.findUnique({ where: { id } });
    if (!before) throw notFound('Không tìm thấy người dùng');
    const user = await this.prisma.user.update({ where: { id }, data: { accountStatus: dto.accountStatus, failedLoginCount: 0, lockedUntil: null }, select: publicSelect });
    if (dto.accountStatus !== 'ACTIVE') {
      await this.prisma.userSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      this.gateway.disconnectUser(id);
    }
    await this.audit.log({ actorId: u.id, action: 'user.status', entityType: 'user', entityId: id, before: { accountStatus: before.accountStatus }, after: dto, meta });
    return user;
  }

  /** Quản trị viên cấp lại mật khẩu tạm thời; người dùng phải đổi khi đăng nhập */
  @RequirePermission(P.USER_MANAGE)
  @Post(':id/reset-password')
  @HttpCode(200)
  async resetPassword(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw notFound('Không tìm thấy người dùng');
    const password = tempPassword();
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id }, data: { passwordHash: await hashPassword(password), mustChangePassword: true, failedLoginCount: 0, lockedUntil: null } }),
      this.prisma.userSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } }),
      this.prisma.passwordResetRequest.updateMany({ where: { userId: id, handledAt: null }, data: { handledAt: new Date(), handledBy: u.id } }),
    ]);
    this.gateway.disconnectUser(id);
    await this.audit.log({ actorId: u.id, action: 'user.reset_password', entityType: 'user', entityId: id, meta });
    return { temporaryPassword: password };
  }

  @RequirePermission(P.USER_MANAGE)
  @Get(':id/login-history')
  loginHistory(@Param('id', ParseUUIDPipe) id: string) {
    return this.prisma.loginHistory.findMany({ where: { userId: id }, orderBy: { createdAt: 'desc' }, take: 100 });
  }
}
