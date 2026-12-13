import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuditController } from './audit/audit.controller';
import { AuditCoreModule } from './audit/audit.service';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { BackupController } from './backup/backup.controller';
import { BackupService } from './backup/backup.service';
import { JwtAuthGuard, PermissionGuard, UserLoader } from './common/guards';
import { AllExceptionsFilter, requestIdMiddleware } from './common/http';
import { ScopeModule } from './common/scope.service';
import { DashboardController } from './dashboard/dashboard.controller';
import { DashboardService } from './dashboard/dashboard.service';
import { FilesController } from './files/files.controller';
import { FilesService } from './files/files.service';
import { NotificationsController } from './notifications/notifications.controller';
import { NotificationsGateway } from './notifications/notifications.gateway';
import { PresenceController } from './notifications/presence.controller';
import { AvatarController } from './users/avatar.controller';
import { ChatController } from './chat/chat.controller';
import { ChatService } from './chat/chat.service';
import { NotificationsService } from './notifications/notifications.service';
import { PushService } from './notifications/push.service';
import { TelegramService } from './notifications/telegram.service';
import { RemindersService } from './notifications/reminders.service';
import { OrgController } from './org/org.controller';
import { CustomersController } from './orders/customers.controller';
import { OrdersService } from './orders/orders.service';
import { ProductsController } from './orders/products.controller';
import { PrismaModule } from './prisma/prisma.service';
import { ReportsController } from './reports/reports.controller';
import { ReportsService } from './reports/reports.service';
import { RolesController } from './roles/roles.controller';
import { SettingsController } from './settings/settings.controller';
import { SettingsService } from './settings/settings.service';
import { TaskConfigController } from './task-config/task-config.controller';
import { SchedulerService } from './tasks/scheduler.service';
import { TaskAccessService } from './tasks/task-access.service';
import { TasksController } from './tasks/tasks.controller';
import { TasksService } from './tasks/tasks.service';
import { WorkflowService } from './tasks/workflow.service';
import { MeController } from './users/me.controller';
import { UsersController } from './users/users.controller';

@Module({
  imports: [
    PrismaModule,
    AuditCoreModule,
    ScopeModule,
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: Number(process.env.RATE_LIMIT ?? 600) }]),
    JwtModule.register({ global: true, secret: process.env.JWT_SECRET, signOptions: { expiresIn: '15m' } }),
  ],
  controllers: [
    AuthController, MeController, UsersController, OrgController, RolesController, SettingsController, TaskConfigController,
    TasksController, CustomersController, ProductsController, FilesController, NotificationsController, PresenceController, AvatarController, ChatController, DashboardController, ReportsController, AuditController, BackupController,
  ],
  providers: [
    UserLoader, ChatService, AuthService, SettingsService, NotificationsGateway, NotificationsService, PushService, TelegramService, RemindersService,
    TaskAccessService, TasksService, OrdersService, WorkflowService, SchedulerService, FilesService, DashboardService, ReportsService, BackupService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(requestIdMiddleware).forRoutes('*');
  }
}
