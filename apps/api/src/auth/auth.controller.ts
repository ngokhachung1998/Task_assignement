import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import type { Request, Response } from 'express';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, Public, ReqMeta, RequestMeta } from '../common/decorators';
import { notFound } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';

class LoginDto {
  @IsString() @MinLength(1) @MaxLength(100) username: string;
  @IsString() @MinLength(1) @MaxLength(200) password: string;
  @IsOptional() @IsBoolean() rememberMe?: boolean;
}
class ChangePasswordDto {
  @IsString() currentPassword: string;
  @IsString() @MaxLength(200) newPassword: string;
}
class ForgotDto {
  @IsString() @MinLength(1) @MaxLength(200) username: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}
class ResetDto {
  @IsString() token: string;
  @IsString() @MaxLength(200) newPassword: string;
}

const RT_COOKIE = 'tms_rt';

class VerifyPasswordDto {
  @IsString() @MaxLength(200) password: string;
}

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService, private prisma: PrismaService) {}

  private setCookie(res: Response, token: string, remember: boolean, expiresAt: Date) {
    res.cookie(RT_COOKIE, token, {
      httpOnly: true,
      secure: process.env.COOKIE_SECURE === 'true',
      sameSite: 'strict',
      path: '/api/v1/auth',
      ...(remember ? { expires: expiresAt } : {}),
    });
  }

  @Public()
  @Throttle({ default: { limit: () => Number(process.env.LOGIN_RATE_LIMIT ?? 10), ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @ReqMeta() meta: RequestMeta, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.login(dto.username, dto.password, !!dto.rememberMe, meta);
    this.setCookie(res, r.refreshToken, r.rememberMe, r.expiresAt);
    return { accessToken: r.accessToken };
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    try {
      const r = await this.auth.refresh(req.cookies?.[RT_COOKIE]);
      this.setCookie(res, r.refreshToken, r.rememberMe, r.expiresAt);
      return { accessToken: r.accessToken };
    } catch (e) {
      res.clearCookie(RT_COOKIE, { path: '/api/v1/auth' });
      throw e;
    }
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@CurrentUser() u: AuthUser, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(u.sessionId);
    res.clearCookie(RT_COOKIE, { path: '/api/v1/auth' });
    return { ok: true };
  }

  @Get('me')
  me(@CurrentUser() u: AuthUser) {
    return this.auth.me(u.id);
  }

  @Post('change-password')
  @HttpCode(200)
  async changePassword(@Body() dto: ChangePasswordDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    await this.auth.changePassword(u.id, dto.currentPassword, dto.newPassword, u.sessionId, meta);
    return { ok: true };
  }

  /** Xác nhận mật khẩu hiện tại (dùng để mở khóa tin nhắn mã hóa trên máy mới) */
  @Throttle({ default: { limit: () => Number(process.env.LOGIN_RATE_LIMIT ?? 10), ttl: 60_000 } })
  @Post('verify-password')
  @HttpCode(200)
  async verify(@Body() dto: VerifyPasswordDto, @CurrentUser() u: AuthUser) {
    return { ok: await this.auth.checkPassword(u.id, dto.password) };
  }

  @Public()
  @Throttle({ default: { limit: () => Number(process.env.LOGIN_RATE_LIMIT ?? 5), ttl: 60_000 } })
  @Post('forgot-password')
  @HttpCode(200)
  forgot(@Body() dto: ForgotDto, @ReqMeta() meta: RequestMeta) {
    return this.auth.forgotPassword(dto.username, dto.note, meta);
  }

  @Public()
  @Throttle({ default: { limit: () => Number(process.env.LOGIN_RATE_LIMIT ?? 10), ttl: 60_000 } })
  @Post('reset-password')
  @HttpCode(200)
  async reset(@Body() dto: ResetDto, @ReqMeta() meta: RequestMeta) {
    await this.auth.resetPassword(dto.token, dto.newPassword, meta);
    return { ok: true };
  }

  @Get('sessions')
  async sessions(@CurrentUser() u: AuthUser) {
    const rows = await this.prisma.userSession.findMany({
      where: { userId: u.id, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { lastUsedAt: 'desc' },
      select: { id: true, ip: true, userAgent: true, createdAt: true, lastUsedAt: true, rememberMe: true, expiresAt: true },
    });
    return rows.map((r) => ({ ...r, current: r.id === u.sessionId }));
  }

  @Delete('sessions/:id')
  async revoke(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    const r = await this.prisma.userSession.updateMany({ where: { id, userId: u.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!r.count) throw notFound();
    return { ok: true };
  }

  @Get('login-history')
  history(@CurrentUser() u: AuthUser) {
    return this.prisma.loginHistory.findMany({
      where: { userId: u.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, ip: true, userAgent: true, success: true, failureReason: true, createdAt: true },
    });
  }
}
