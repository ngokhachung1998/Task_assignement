import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { IS_PUBLIC, REQUIRED_PERMS } from './decorators';
import { forbidden } from './errors';
import { AuthUser } from './auth-user';

@Injectable()
export class UserLoader {
  constructor(private prisma: PrismaService) {}
  async load(userId: string, sessionId: string): Promise<AuthUser | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } } },
    });
    if (!user || user.accountStatus !== 'ACTIVE') return null;
    const permissions = new Set<string>();
    for (const ur of user.roles) for (const rp of ur.role.permissions) permissions.add(rp.permission.code);
    return {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      departmentId: user.departmentId,
      roles: user.roles.map((r) => r.role.code),
      permissions,
      sessionId,
      mustChangePassword: user.mustChangePassword,
    };
  }
}

/** Xác thực JWT cho mọi API (trừ @Public) và kiểm tra phiên còn hiệu lực */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private jwt: JwtService,
    private prisma: PrismaService,
    private loader: UserLoader,
  ) {}
  async canActivate(ctx: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;
    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Vui lòng đăng nhập' });
    let payload: { sub: string; sid: string };
    try {
      payload = await this.jwt.verifyAsync(token);
    } catch {
      throw new UnauthorizedException({ code: 'TOKEN_EXPIRED', message: 'Phiên đăng nhập đã hết hạn' });
    }
    const session = await this.prisma.userSession.findUnique({ where: { id: payload.sid } });
    if (!session || session.revokedAt || session.expiresAt < new Date())
      throw new UnauthorizedException({ code: 'SESSION_REVOKED', message: 'Phiên đăng nhập không còn hiệu lực' });
    const user = await this.loader.load(payload.sub, payload.sid);
    if (!user) throw new UnauthorizedException({ code: 'ACCOUNT_DISABLED', message: 'Tài khoản đã bị khóa hoặc ngừng hoạt động' });
    req.user = user;
    // cập nhật thời gian truy cập gần nhất (tối đa 1 lần/phút)
    const now = new Date();
    if (now.getTime() - session.lastUsedAt.getTime() > 60_000) {
      await this.prisma.userSession.update({ where: { id: session.id }, data: { lastUsedAt: now } });
      await this.prisma.user.update({ where: { id: user.id }, data: { lastSeenAt: now } });
    }
    return true;
  }
}

/** Kiểm tra quyền chức năng theo @RequirePermission */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private reflector: Reflector) {}
  canActivate(ctx: ExecutionContext) {
    const perms = this.reflector.getAllAndOverride<string[]>(REQUIRED_PERMS, [ctx.getHandler(), ctx.getClass()]);
    if (!perms || perms.length === 0) return true;
    const user: AuthUser | undefined = ctx.switchToHttp().getRequest().user;
    if (!user) return false;
    if (perms.some((p) => user.permissions.has(p))) return true;
    throw forbidden();
  }
}
