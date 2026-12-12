import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuditService } from '../audit/audit.service';
import { RequestMeta } from '../common/decorators';
import { badRequest } from '../common/errors';
import { NotificationsService } from '../notifications/notifications.service';
import { ScopeService } from '../common/scope.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { assertStrongPassword, hashPassword, randomToken, sha256, verifyPassword } from './password';

const GENERIC_FAIL = 'Tên đăng nhập hoặc mật khẩu không đúng';

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    private settings: SettingsService,
    private audit: AuditService,
    private notifications: NotificationsService,
    private scope: ScopeService,
  ) {}

  private async recordLogin(usernameAttempt: string, userId: string | null, success: boolean, meta: RequestMeta, failureReason?: string) {
    await this.prisma.loginHistory.create({
      data: { usernameAttempt, userId, success, failureReason, ip: meta.ip, userAgent: meta.userAgent },
    });
  }

  async login(username: string, password: string, rememberMe: boolean, meta: RequestMeta) {
    const sec = await this.settings.get('security');
    const uname = (username || '').trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { username: uname } });
    if (!user) {
      await verifyPassword('$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHQ$RdescudvJCsgt3ub+b+dWRWJTmaaJObG', password); // cân bằng thời gian
      await this.recordLogin(uname, null, false, meta, 'USER_NOT_FOUND');
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: GENERIC_FAIL });
    }
    if (user.accountStatus === 'INACTIVE') {
      await this.recordLogin(uname, user.id, false, meta, 'INACTIVE');
      throw new UnauthorizedException({ code: 'ACCOUNT_INACTIVE', message: 'Tài khoản đã ngừng hoạt động' });
    }
    if (user.accountStatus === 'LOCKED') {
      await this.recordLogin(uname, user.id, false, meta, 'LOCKED');
      throw new UnauthorizedException({ code: 'ACCOUNT_LOCKED', message: 'Tài khoản đã bị khóa, vui lòng liên hệ quản trị viên' });
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await this.recordLogin(uname, user.id, false, meta, 'TEMP_LOCKED');
      const mins = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
      throw new UnauthorizedException({ code: 'TEMP_LOCKED', message: `Đăng nhập sai quá nhiều lần, thử lại sau ${mins} phút` });
    }
    const ok = await verifyPassword(user.passwordHash, password);
    if (!ok) {
      const count = user.failedLoginCount + 1;
      const lock = count >= sec.maxFailedLogins;
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLoginCount: lock ? 0 : count, lockedUntil: lock ? new Date(Date.now() + sec.lockMinutes * 60000) : undefined },
      });
      await this.recordLogin(uname, user.id, false, meta, 'WRONG_PASSWORD');
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: GENERIC_FAIL });
    }
    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date(), lastSeenAt: new Date() },
    });
    await this.recordLogin(uname, user.id, true, meta);
    return this.createSession(user.id, rememberMe, meta);
  }

  async createSession(userId: string, rememberMe: boolean, meta: RequestMeta) {
    const sec = await this.settings.get('security');
    const refreshToken = randomToken();
    const ttlMs = rememberMe ? sec.rememberDays * 86400_000 : sec.sessionHours * 3600_000;
    const session = await this.prisma.userSession.create({
      data: {
        userId,
        refreshTokenHash: sha256(refreshToken),
        rememberMe,
        ip: meta.ip,
        userAgent: meta.userAgent,
        expiresAt: new Date(Date.now() + ttlMs),
      },
    });
    const accessToken = await this.jwt.signAsync({ sub: userId, sid: session.id });
    return { accessToken, refreshToken, rememberMe, expiresAt: session.expiresAt };
  }

  /** Xoay vòng refresh token: token cũ bị vô hiệu ngay khi dùng */
  async refresh(refreshToken: string | undefined) {
    if (!refreshToken) throw new UnauthorizedException({ code: 'NO_SESSION', message: 'Vui lòng đăng nhập' });
    const session = await this.prisma.userSession.findFirst({ where: { refreshTokenHash: sha256(refreshToken) } });
    if (!session || session.revokedAt || session.expiresAt < new Date())
      throw new UnauthorizedException({ code: 'SESSION_REVOKED', message: 'Phiên đăng nhập đã hết hạn' });
    const user = await this.prisma.user.findUnique({ where: { id: session.userId } });
    if (!user || user.accountStatus !== 'ACTIVE') {
      await this.prisma.userSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
      throw new UnauthorizedException({ code: 'ACCOUNT_DISABLED', message: 'Tài khoản đã bị khóa hoặc ngừng hoạt động' });
    }
    const next = randomToken();
    await this.prisma.userSession.update({ where: { id: session.id }, data: { refreshTokenHash: sha256(next), lastUsedAt: new Date() } });
    const accessToken = await this.jwt.signAsync({ sub: user.id, sid: session.id });
    return { accessToken, refreshToken: next, rememberMe: session.rememberMe, expiresAt: session.expiresAt };
  }

  async logout(sessionId: string) {
    await this.prisma.userSession.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async checkPassword(userId: string, password: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordHash: true } });
    return verifyPassword(user.passwordHash, password);
  }

  async changePassword(userId: string, current: string, next: string, keepSessionId: string, meta: RequestMeta) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await verifyPassword(user.passwordHash, current))) throw badRequest('Mật khẩu hiện tại không đúng', 'WRONG_PASSWORD');
    assertStrongPassword(next);
    if (current === next) throw badRequest('Mật khẩu mới phải khác mật khẩu hiện tại');
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(next), mustChangePassword: false } });
    await this.prisma.userSession.updateMany({ where: { userId, id: { not: keepSessionId }, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit.log({ actorId: userId, action: 'auth.change_password', entityType: 'user', entityId: userId, meta });
  }

  /**
   * Quên mật khẩu: nếu SMTP đã cấu hình và tài khoản có email thì gửi link đặt lại.
   * Nếu không, tạo yêu cầu để quản trị viên cấp lại mật khẩu. Luôn trả cùng một thông điệp.
   */
  async forgotPassword(username: string, note: string | undefined, meta: RequestMeta) {
    const uname = (username || '').trim().toLowerCase();
    const user = await this.prisma.user.findFirst({ where: { OR: [{ username: uname }, { email: uname }] } });
    const smtp = await this.settings.smtpReady();
    let channel: 'email' | 'admin' = 'admin';
    if (user && user.accountStatus === 'ACTIVE' && smtp && user.email) {
      const token = randomToken(32);
      await this.prisma.passwordResetToken.create({
        data: { userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 30 * 60000) },
      });
      const link = `${process.env.APP_URL || 'http://localhost:5173'}/reset-password?token=${token}`;
      try {
        await this.settings.sendMail(
          user.email,
          'Đặt lại mật khẩu',
          `<p>Xin chào ${user.fullName},</p><p>Nhấn vào liên kết sau để đặt lại mật khẩu (hiệu lực 30 phút):</p><p><a href="${link}">${link}</a></p><p>Nếu bạn không yêu cầu, hãy bỏ qua email này.</p>`,
        );
        channel = 'email';
      } catch {
        channel = 'admin';
      }
    }
    if (channel === 'admin') {
      const req = await this.prisma.passwordResetRequest.create({ data: { username: uname, userId: user?.id, note, ip: meta.ip } });
      if (user) {
        const admins = await this.prisma.user.findMany({
          where: { accountStatus: 'ACTIVE', roles: { some: { role: { permissions: { some: { permission: { code: 'user.manage' } } } } } } },
          select: { id: true },
        });
        await this.notifications.notify(
          admins.map((a) => a.id),
          { type: 'PASSWORD_RESET_REQUEST', title: `${user.fullName} yêu cầu cấp lại mật khẩu`, body: note, data: { requestId: req.id, userId: user.id } },
        );
      }
    }
    return {
      message:
        channel === 'email'
          ? 'Nếu tài khoản tồn tại, hướng dẫn đặt lại mật khẩu đã được gửi tới email của bạn.'
          : 'Yêu cầu đã được gửi tới quản trị viên. Quản trị viên sẽ cấp lại mật khẩu cho bạn.',
    };
  }

  async resetPassword(token: string, newPassword: string, meta: RequestMeta) {
    assertStrongPassword(newPassword);
    const rec = await this.prisma.passwordResetToken.findUnique({ where: { tokenHash: sha256(token || '') } });
    if (!rec || rec.usedAt || rec.expiresAt < new Date()) throw badRequest('Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn', 'INVALID_TOKEN');
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: rec.userId },
        data: { passwordHash: await hashPassword(newPassword), failedLoginCount: 0, lockedUntil: null, mustChangePassword: false },
      }),
      this.prisma.passwordResetToken.update({ where: { id: rec.id }, data: { usedAt: new Date() } }),
      this.prisma.userSession.updateMany({ where: { userId: rec.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await this.audit.log({ actorId: rec.userId, action: 'auth.reset_password', entityType: 'user', entityId: rec.userId, meta });
  }

  async me(userId: string) {
    const u = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        department: { select: { id: true, name: true } },
        position: { select: { id: true, name: true } },
        roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
        managedDepartments: { select: { id: true, name: true } },
      },
    });
    const permissions = [...new Set(u.roles.flatMap((r) => r.role.permissions.map((p) => p.permission.code)))];
    return {
      id: u.id,
      username: u.username,
      fullName: u.fullName,
      email: u.email,
      phone: u.phone,
      department: u.department,
      position: u.position,
      roles: u.roles.map((r) => ({ code: r.role.code, name: r.role.name })),
      permissions,
      isManager: u.managedDepartments.length > 0 || u.roles.some((r) => r.role.code === 'MANAGER'),
      managedDepartments: u.managedDepartments,
      isAccountant: await this.scope.isAccountant({ id: u.id, departmentId: u.departmentId }),
      mustChangePassword: u.mustChangePassword,
      lastLoginAt: u.lastLoginAt,
    };
  }
}
