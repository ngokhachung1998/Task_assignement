import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { CreateTaskDto } from './dto';
import { UserLoader } from '../common/guards';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { TasksService } from './tasks.service';

/** Tác vụ nền: gửi nhắc trước hạn, cảnh báo quá hạn hằng ngày, sinh công việc định kỳ */
@Injectable()
export class SchedulerService {
  private logger = new Logger('Scheduler');
  private running = false;
  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
    private settings: SettingsService,
    private tasks: TasksService,
    private loader: UserLoader,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async tick() {
    if (this.running || process.env.DISABLE_SCHEDULER === 'true') return;
    this.running = true;
    try {
      await this.sendDueReminders();
      await this.overdueDaily();
      await this.generateRecurring();
    } catch (e) {
      this.logger.error('Lỗi tác vụ nền', (e as Error).stack);
    } finally {
      this.running = false;
    }
  }

  async sendDueReminders(now = new Date()) {
    const due = await this.prisma.scheduledReminder.findMany({
      where: { sentAt: null, kind: 'DUE_SOON', remindAt: { lte: now } },
      include: { task: true },
      take: 500,
    });
    for (const r of due) {
      // đánh dấu trước để không gửi trùng khi chạy song song
      const claimed = await this.prisma.scheduledReminder.updateMany({ where: { id: r.id, sentAt: null }, data: { sentAt: now } });
      if (!claimed.count) continue;
      if (r.task.deletedAt || !['TODO', 'IN_PROGRESS'].includes(r.task.status)) continue;
      const hours = Math.max(0, Math.round((r.task.dueAt.getTime() - now.getTime()) / 3600000));
      const when = hours >= 24 ? `${Math.round(hours / 24)} ngày` : `${hours} giờ`;
      await this.notifications.notify([r.userId], {
        type: 'TASK_DUE_SOON',
        title: `${r.task.code} sắp đến hạn (còn khoảng ${when})`,
        body: r.task.title,
        taskId: r.taskId,
      });
    }
  }

  /** Mỗi ngày vào giờ cấu hình: nhắc người thực hiện và người giao việc về công việc quá hạn */
  async overdueDaily(now = new Date(), force = false) {
    const cfg = await this.settings.get('reminders');
    const vnHour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Ho_Chi_Minh' }).format(now));
    if (!force && vnHour !== cfg.overdueHour) return;
    const dayStart = new Date(now.getTime() - 20 * 3600000);
    const overdue = await this.prisma.task.findMany({
      where: { deletedAt: null, dueAt: { lt: now }, status: { in: ['TODO', 'IN_PROGRESS', 'PENDING_APPROVAL'] } },
      include: { participants: { where: { role: { in: ['OWNER', 'COLLABORATOR'] } } } },
    });
    for (const t of overdue) {
      const already = await this.prisma.scheduledReminder.findFirst({ where: { taskId: t.id, kind: 'OVERDUE', sentAt: { gte: dayStart } } });
      if (already) continue;
      await this.prisma.scheduledReminder.create({ data: { taskId: t.id, userId: t.assignerId, remindAt: now, kind: 'OVERDUE', sentAt: now } });
      const days = Math.max(1, Math.floor((now.getTime() - t.dueAt.getTime()) / 86400000));
      await this.notifications.notify([...t.participants.map((p) => p.userId), t.assignerId], {
        type: 'TASK_OVERDUE',
        title: `${t.code} đã quá hạn ${days} ngày`,
        body: t.title,
        taskId: t.id,
      }, { excludeActor: false });
    }
  }

  async generateRecurring(now = new Date()) {
    const rules = await this.prisma.recurrenceRule.findMany({ where: { isActive: true, nextRunAt: { lte: now } }, include: { template: true } });
    for (const r of rules) {
      const next = this.tasks.addInterval(r.nextRunAt, r.frequency, r.interval);
      const claimed = await this.prisma.recurrenceRule.updateMany({ where: { id: r.id, nextRunAt: r.nextRunAt }, data: { nextRunAt: next } });
      if (!claimed.count) continue;
      const creator = await this.loader.load(r.template.createdBy, 'system');
      if (!creator) {
        await this.prisma.recurrenceRule.update({ where: { id: r.id }, data: { isActive: false } });
        continue;
      }
      const { firstTaskId, ...payload } = r.template.payload as unknown as CreateTaskDto & { firstTaskId?: string };
      const due = new Date(now.getTime() + r.durationDays * 86400000);
      try {
        await this.tasks.create(creator, { ...payload, startDate: now.toISOString(), dueAt: due.toISOString(), recurrence: undefined }, { requestId: 'scheduler' });
      } catch (e) {
        this.logger.warn(`Không sinh được công việc định kỳ ${r.id}: ${(e as Error).message}`);
      }
    }
  }
}
