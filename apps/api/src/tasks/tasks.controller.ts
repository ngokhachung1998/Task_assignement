import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta } from '../common/decorators';
import { ApproveDto, CommentDto, InvoiceBatchDto, InvoiceDto, CreateTaskDto, ProgressDto, ReasonDto, ResumeDto, SubmitDto, TaskListQuery, TransferDto, UpdateTaskDto } from './dto';
import { TasksService } from './tasks.service';
import { WorkflowService } from './workflow.service';
import { OrdersService } from '../orders/orders.service';

class EditCommentDto {
  @IsString() @MinLength(1) @MaxLength(5000) content: string;
}

@Controller('tasks')
export class TasksController {
  constructor(private tasks: TasksService, private wf: WorkflowService, private orders: OrdersService) {}

  @Get()
  list(@Query() q: TaskListQuery, @CurrentUser() u: AuthUser) {
    return this.tasks.list(u, q);
  }

  @Post()
  create(@Body() dto: CreateTaskDto, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.tasks.create(u, dto, m);
  }

  /** Xuất một hóa đơn cho nhiều việc cùng khách hàng */
  @Post('invoice-batch') @HttpCode(200)
  invoiceBatch(@Body() dto: InvoiceBatchDto, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.orders.invoiceBatch(u, dto, m);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return this.tasks.get(u, id);
  }

  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTaskDto, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.tasks.update(u, id, dto, m);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.tasks.remove(u, id, m);
  }

  // ----- quy trình trạng thái -----
  @Post(':id/accept') @HttpCode(200)
  accept(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.wf.accept(u, id, m);
  }
  @Post(':id/submit') @HttpCode(200)
  submit(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SubmitDto, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.wf.submit(u, id, dto, m);
  }
  @Post(':id/withdraw') @HttpCode(200)
  withdraw(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.wf.withdraw(u, id, m);
  }
  @Post(':id/approve') @HttpCode(200)
  approve(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ApproveDto, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.wf.approve(u, id, dto, m);
  }
  @Post(':id/reject') @HttpCode(200)
  reject(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.wf.reject(u, id, dto.reason, m);
  }
  @Post(':id/hold') @HttpCode(200)
  hold(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.wf.hold(u, id, dto.reason, m);
  }
  @Post(':id/resume') @HttpCode(200)
  resume(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ResumeDto, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.wf.resume(u, id, dto, m);
  }
  @Post(':id/cancel') @HttpCode(200)
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.wf.cancel(u, id, dto.reason, m);
  }
  @Post(':id/reopen') @HttpCode(200)
  reopen(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.wf.reopen(u, id, dto.reason, m);
  }
  @Post(':id/transfer') @HttpCode(200)
  transfer(@Param('id', ParseUUIDPipe) id: string, @Body() dto: TransferDto, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.wf.transfer(u, id, dto, m);
  }
  @Post(':id/transfer-request') @HttpCode(200)
  requestTransfer(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.wf.requestTransfer(u, id, dto.reason, m);
  }

  // ----- đơn hàng: sản xuất → kế toán xuất hóa đơn -----
  @Post(':id/order/handover') @HttpCode(200)
  handover(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.orders.handover(u, id, m);
  }
  @Post(':id/order/invoiced') @HttpCode(200)
  invoiced(@Param('id', ParseUUIDPipe) id: string, @Body() dto: InvoiceDto, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.orders.markInvoiced(u, id, dto, m);
  }
  @Post(':id/order/approve-draft') @HttpCode(200)
  approveDraft(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.orders.approveDraft(u, id, m);
  }
  @Post(':id/order/reject-draft') @HttpCode(200)
  rejectDraft(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.orders.rejectDraft(u, id, dto.reason, m);
  }
  @Post(':id/order/report-wrong-invoice') @HttpCode(200)
  reportWrongInvoice(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.orders.reportWrongInvoice(u, id, dto.reason, m);
  }
  @Post(':id/order/no-invoice') @HttpCode(200)
  noInvoice(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.orders.markNoInvoice(u, id, m);
  }
  @Post(':id/order/undo-invoice') @HttpCode(200)
  undoInvoice(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.orders.undoInvoice(u, id, dto.reason, m);
  }

  // ----- tiến độ, trao đổi, lịch sử -----
  @Get(':id/progress')
  progressList(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return this.wf.progressList(u, id);
  }
  @Post(':id/progress')
  progress(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ProgressDto, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.wf.progress(u, id, dto, m);
  }
  @Get(':id/comments')
  comments(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return this.wf.comments(u, id);
  }
  @Post(':id/comments')
  addComment(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CommentDto, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.wf.addComment(u, id, dto, m);
  }
  @Put(':id/comments/:cid')
  editComment(@Param('id', ParseUUIDPipe) id: string, @Param('cid', ParseUUIDPipe) cid: string, @Body() dto: EditCommentDto, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.wf.editComment(u, id, cid, dto.content, m);
  }
  @Delete(':id/comments/:cid')
  deleteComment(@Param('id', ParseUUIDPipe) id: string, @Param('cid', ParseUUIDPipe) cid: string, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.wf.deleteComment(u, id, cid, m);
  }
  @Get(':id/history')
  history(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return this.wf.history(u, id);
  }
  @Post(':id/watch') @HttpCode(200)
  watch(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return this.wf.watch(u, id, true);
  }
  @Delete(':id/watch')
  unwatch(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return this.wf.watch(u, id, false);
  }
}
