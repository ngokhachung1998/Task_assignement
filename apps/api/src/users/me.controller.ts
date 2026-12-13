import { Body, Controller, Delete, Get, HttpCode, Post, Put } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsInt, Max, Min } from 'class-validator';
import { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators';
import { RemindersService } from '../notifications/reminders.service';
import { TelegramService } from '../notifications/telegram.service';
import { PrismaService } from '../prisma/prisma.service';
import { badRequest } from '../common/errors';

class ReminderDto {
  @IsArray() @ArrayMaxSize(10) @IsInt({ each: true }) @Min(0, { each: true }) @Max(60, { each: true }) days: number[];
}

/** Cài đặt cá nhân của người dùng */
@Controller('me')
export class MeController {
  constructor(private reminders: RemindersService, private telegram: TelegramService, private prisma: PrismaService) {}

  @Get('reminders')
  async get(@CurrentUser() u: AuthUser) {
    return { days: await this.reminders.getUserOffsets(u.id) };
  }

  @Put('reminders')
  async set(@Body() dto: ReminderDto, @CurrentUser() u: AuthUser) {
    await this.reminders.setUserOffsets(u.id, [...new Set(dto.days)].sort((a, b) => a - b));
    return { days: await this.reminders.getUserOffsets(u.id) };
  }

  /** Trạng thái liên kết Telegram của chính mình */
  @Get('telegram')
  telegramStatus(@CurrentUser() u: AuthUser) {
    return this.telegram.status(u.id);
  }

  /** Tạo đường dẫn liên kết (mã dùng một lần, hết hạn sau 15 phút) */
  @Post('telegram/link')
  @HttpCode(200)
  async telegramLink(@CurrentUser() u: AuthUser) {
    const link = await this.telegram.createLink(u.id);
    if (!link) throw badRequest('Quản trị viên chưa bật thông báo qua Telegram', 'TELEGRAM_DISABLED');
    return link;
  }

  @Delete('telegram')
  async telegramUnlink(@CurrentUser() u: AuthUser) {
    await this.telegram.unlink(u.id);
    return this.telegram.status(u.id);
  }

  @Post('telegram/test')
  @HttpCode(200)
  async telegramTest(@CurrentUser() u: AuthUser) {
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { telegramChatId: true, fullName: true } });
    if (!me.telegramChatId) throw badRequest('Bạn chưa liên kết Telegram');
    return { ok: await this.telegram.sendTest(me.telegramChatId, me.fullName) };
  }
}
