import { Body, Controller, Get, Put } from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsInt, Max, Min } from 'class-validator';
import { AuthUser } from '../common/auth-user';
import { CurrentUser } from '../common/decorators';
import { RemindersService } from '../notifications/reminders.service';

class ReminderDto {
  @IsArray() @ArrayMaxSize(10) @IsInt({ each: true }) @Min(0, { each: true }) @Max(60, { each: true }) days: number[];
}

/** Cài đặt cá nhân của người dùng */
@Controller('me')
export class MeController {
  constructor(private reminders: RemindersService) {}

  @Get('reminders')
  async get(@CurrentUser() u: AuthUser) {
    return { days: await this.reminders.getUserOffsets(u.id) };
  }

  @Put('reminders')
  async set(@Body() dto: ReminderDto, @CurrentUser() u: AuthUser) {
    await this.reminders.setUserOffsets(u.id, [...new Set(dto.days)].sort((a, b) => a - b));
    return { days: await this.reminders.getUserOffsets(u.id) };
  }
}
