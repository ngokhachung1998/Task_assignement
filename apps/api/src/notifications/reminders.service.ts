import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

/**
 * Lập lịch nhắc trước hạn cho từng người thực hiện.
 * Thứ tự ưu tiên mốc nhắc: riêng công việc > riêng người dùng > loại công việc > mặc định hệ thống.
 */
@Injectable()
export class RemindersService {
  constructor(private prisma: PrismaService, private settings: SettingsService) {}

  async offsetsFor(task: { reminderOffsets: number[]; taskTypeId: string }, userId: string): Promise<number[]> {
    if (task.reminderOffsets.length) return task.reminderOffsets;
    const userSetting = await this.prisma.reminderSetting.findFirst({ where: { scope: 'USER', scopeId: userId } });
    if (userSetting?.offsetsMinutes.length) return userSetting.offsetsMinutes;
    const typeSetting = await this.prisma.reminderSetting.findFirst({ where: { scope: 'TASK_TYPE', scopeId: task.taskTypeId } });
    if (typeSetting?.offsetsMinutes.length) return typeSetting.offsetsMinutes;
    const sys = await this.settings.get('reminders');
    return sys.defaultOffsetsDays.map((d) => d * 1440);
  }

  async schedule(taskId: string) {
    const task = await this.prisma.task.findUnique({ where: { id: taskId }, include: { participants: { where: { role: { in: ['OWNER', 'COLLABORATOR'] } } } } });
    await this.prisma.scheduledReminder.deleteMany({ where: { taskId, sentAt: null, kind: 'DUE_SOON' } });
    if (!task || task.deletedAt || !['TODO', 'IN_PROGRESS'].includes(task.status)) return;
    const now = Date.now();
    const rows: { taskId: string; userId: string; remindAt: Date; kind: 'DUE_SOON' }[] = [];
    for (const p of task.participants) {
      for (const off of await this.offsetsFor(task, p.userId)) {
        const at = task.dueAt.getTime() - off * 60000;
        if (at > now) rows.push({ taskId, userId: p.userId, remindAt: new Date(at), kind: 'DUE_SOON' });
      }
    }
    if (rows.length) await this.prisma.scheduledReminder.createMany({ data: rows });
  }

  async setUserOffsets(userId: string, days: number[]) {
    await this.prisma.reminderSetting.deleteMany({ where: { scope: 'USER', scopeId: userId } });
    if (days.length) await this.prisma.reminderSetting.create({ data: { scope: 'USER', scopeId: userId, offsetsMinutes: days.map((d) => d * 1440) } });
  }

  async getUserOffsets(userId: string) {
    const r = await this.prisma.reminderSetting.findFirst({ where: { scope: 'USER', scopeId: userId } });
    return r ? r.offsetsMinutes.map((m) => m / 1440) : null;
  }
}
