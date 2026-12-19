import { TargetType, TaskStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested,
} from 'class-validator';
import { PageQuery } from '../common/pagination';

export class TargetDto {
  @IsEnum(TargetType) type: TargetType;
  @IsUUID() id: string;
}

export class RecurrenceDto {
  @IsIn(['DAILY', 'WEEKLY', 'MONTHLY']) frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  @IsInt() @Min(1) @Max(12) interval: number;
  @IsInt() @Min(1) @Max(365) durationDays: number;
}

export class TaskItemDto {
  /** Hàng trong danh mục: id sản phẩm. Hàng ngoài danh mục: id do trình duyệt tạo (UUID) */
  @IsUUID() productId: string;
  /** Hàng không có sẵn trong danh mục, người giao tự nhập tên và đơn vị */
  @IsOptional() @IsBoolean() custom?: boolean;
  @IsOptional() @IsString() @MaxLength(200) name?: string;
  @IsOptional() @IsString() @MaxLength(30) unit?: string;
  /** Hàng ngoài danh mục là phụ kiện: id của hàng chính đi kèm */
  @IsOptional() @IsUUID() parentProductId?: string;
  @IsInt() @Min(1, { message: 'Số lượng phải từ 1' }) @Max(1000000) quantity: number;
}

export class CreateTaskDto {
  @IsString() @MinLength(3) @MaxLength(300) title: string;
  @IsUUID() taskTypeId: string;
  @IsUUID() priorityId: string;
  @IsOptional() @IsString() @MaxLength(20000) description?: string;
  @IsOptional() @IsString() @MaxLength(5000) objective?: string;
  @IsOptional() @IsString() @MaxLength(5000) expectedOutput?: string;
  @IsOptional() @IsString() @MaxLength(5000) acceptanceCriteria?: string;
  @IsOptional() @IsString() @MaxLength(5000) internalNote?: string;
  @IsOptional() @IsDateString() startDate?: string;
  @IsDateString() dueAt: string;
  @IsOptional() @IsUUID() departmentId?: string;
  @IsIn(['SHARED', 'SPLIT']) assignMode: 'SHARED' | 'SPLIT';
  @IsArray() @ArrayMinSize(1, { message: 'Phải chọn người hoặc đơn vị được giao' }) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => TargetDto) targets: TargetDto[];
  @IsOptional() @IsUUID() ownerId?: string;
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) collaboratorIds?: string[];
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) supervisorIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('all', { each: true }) approverIds?: string[];
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) watcherIds?: string[];
  @IsOptional() @IsObject() customFields?: Record<string, unknown>;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsInt({ each: true }) @Min(0, { each: true }) @Max(60, { each: true }) reminderDays?: number[];
  @IsOptional() @ValidateNested() @Type(() => RecurrenceDto) recurrence?: RecurrenceDto;
  /** Đơn hàng của khách hàng nào (bỏ trống nếu không phải đơn hàng) */
  @IsOptional() @IsUUID() customerId?: string;
  /** Có khách hàng nhưng không cần xuất hóa đơn: false thì việc không chuyển phòng kế toán (mặc định true) */
  @IsOptional() @IsBoolean() needsInvoice?: boolean;
  /** Hàng hóa (hàng chính, phụ kiện) và số lượng */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => TaskItemDto) items?: TaskItemDto[];
}

export class UpdateTaskDto {
  @IsInt() rowVersion: number;
  @IsOptional() @IsString() @MinLength(3) @MaxLength(300) title?: string;
  @IsOptional() @IsUUID() priorityId?: string;
  @IsOptional() @IsString() @MaxLength(20000) description?: string;
  @IsOptional() @IsString() @MaxLength(5000) objective?: string;
  @IsOptional() @IsString() @MaxLength(5000) expectedOutput?: string;
  @IsOptional() @IsString() @MaxLength(5000) acceptanceCriteria?: string;
  @IsOptional() @IsString() @MaxLength(5000) internalNote?: string;
  @IsOptional() @IsDateString() startDate?: string | null;
  @IsOptional() @IsDateString() dueAt?: string;
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) collaboratorIds?: string[];
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) supervisorIds?: string[];
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) watcherIds?: string[];
  @IsOptional() @IsObject() customFields?: Record<string, unknown>;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsInt({ each: true }) reminderDays?: number[];
  /** null: bỏ gắn khách hàng */
  @IsOptional() @ValidateIf((o) => o.customerId !== null) @IsUUID() customerId?: string | null;
  @IsOptional() @IsBoolean() needsInvoice?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => TaskItemDto) items?: TaskItemDto[];
}

export class InvoiceBatchDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsUUID('all', { each: true }) taskIds: string[];
  @IsString() @MinLength(1, { message: 'Nhập số hóa đơn' }) @MaxLength(50) invoiceNo: string;
  @IsOptional() @IsDateString() invoicedAt?: string;
}

export class InvoiceDto {
  @IsOptional() @IsString() @MaxLength(50) invoiceNo?: string;
  /** Tài liệu "Hóa đơn đã ký" vừa tải lên (bắt buộc khi xác nhận xuất hóa đơn) */
  @IsOptional() @IsUUID() signedDocumentId?: string;
  @IsOptional() @IsDateString() invoicedAt?: string;
}

export class ReasonDto {
  @IsString() @MinLength(3, { message: 'Vui lòng ghi rõ lý do (ít nhất 3 ký tự)' }) @MaxLength(2000) reason: string;
}
export class OptionalReasonDto {
  @IsOptional() @IsString() @MaxLength(2000) reason?: string;
}
export class ResumeDto {
  @IsOptional() @IsString() @MaxLength(2000) reason?: string;
  @IsOptional() @IsDateString() dueAt?: string;
}
export class ApproveDto {
  @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}
export class TransferDto {
  @IsUUID() toUserId: string;
  @IsString() @MinLength(3) @MaxLength(2000) reason: string;
}
export class ItemDoneDto {
  @IsUUID() productId: string;
  @IsInt() @Min(0) @Max(1000000) doneQuantity: number;
}

export class ProgressDto {
  @IsInt() @Min(0) @Max(100) percent: number;
  /** Số lượng đã hoàn thành theo từng mục hàng hóa; có thì % tiến độ tính theo số lượng */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ItemDoneDto) itemsDone?: ItemDoneDto[];
  @IsString() @MinLength(3) @MaxLength(10000) content: string;
  @IsOptional() @IsString() @MaxLength(5000) difficulties?: string;
  @IsOptional() @IsString() @MaxLength(5000) supportRequest?: string;
  @IsOptional() @IsString() @MaxLength(5000) result?: string;
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) attachmentVersionIds?: string[];
}
export class SubmitDto {
  @IsString() @MinLength(3) @MaxLength(10000) summary: string;
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) attachmentVersionIds?: string[];
}
export class CommentDto {
  @IsString() @MinLength(1) @MaxLength(5000) content: string;
  @IsOptional() @IsUUID() parentId?: string;
  /** Góp ý cho một tài liệu cụ thể trong công việc */
  @IsOptional() @IsUUID() documentId?: string;
}

const toBool = ({ value }: { value: unknown }) => value === true || value === 'true' || value === '1';

export class TaskListQuery extends PageQuery {
  @IsOptional() @IsIn(['my', 'assigned', 'created', 'approval', 'invoice', 'invoiced', 'all']) view?: 'my' | 'assigned' | 'created' | 'approval' | 'invoice' | 'invoiced' | 'all';
  @IsOptional() @Transform(({ value }) => (Array.isArray(value) ? value : String(value).split(','))) @IsEnum(TaskStatus, { each: true }) status?: TaskStatus[];
  @IsOptional() @IsUUID() priorityId?: string;
  @IsOptional() @IsUUID() taskTypeId?: string;
  @IsOptional() @IsUUID() departmentId?: string;
  @IsOptional() @IsUUID() assigneeId?: string;
  @IsOptional() @IsUUID() assignerId?: string;
  @IsOptional() @IsUUID() customerId?: string;
  /** Lọc theo giai đoạn đơn hàng; READY = đã sản xuất xong, chưa chuyển kế toán; ORDER = mọi đơn hàng; NONE = không gắn khách hàng */
  @IsOptional() @IsIn(['PRODUCTION', 'READY', 'AWAITING_INVOICE', 'INVOICED', 'ORDER', 'NONE']) orderStage?: string;
  /** Hóa đơn: NONE = chưa có nháp, PENDING = nháp chờ duyệt, APPROVED = nháp đã duyệt (sẵn sàng ký), HAS = có nháp */
  @IsOptional() @IsIn(['NONE', 'HAS', 'PENDING', 'APPROVED', 'REJECTED']) invoiceDraft?: 'NONE' | 'HAS' | 'PENDING' | 'APPROVED' | 'REJECTED';
  /** Nhóm trong trang Công việc: DOING đang thực hiện · TODO chờ tiếp nhận · ACCOUNTING đã xong, chờ phòng kế toán · DONE hoàn thành · CANCELLED đã hủy */
  @IsOptional() @IsIn(['DOING', 'TODO', 'ACCOUNTING', 'DONE', 'CANCELLED']) group?: 'DOING' | 'TODO' | 'ACCOUNTING' | 'DONE' | 'CANCELLED';
  /** Trả kèm số việc theo từng nhóm */
  @IsOptional() @Transform(toBool) @IsBoolean() withGroupCounts?: boolean;
  @IsOptional() @IsDateString() dueFrom?: string;
  @IsOptional() @IsDateString() dueTo?: string;
  @IsOptional() @Transform(toBool) @IsBoolean() overdue?: boolean;
  @IsOptional() @Transform(toBool) @IsBoolean() dueSoon?: boolean;
  @IsOptional() @Transform(toBool) @IsBoolean() rework?: boolean;
  @IsOptional() @Transform(toBool) @IsBoolean() slow?: boolean;
  /** Trả kèm số công việc theo từng loại (bỏ qua bộ lọc loại công việc) */
  @IsOptional() @Transform(toBool) @IsBoolean() withTypeCounts?: boolean;
  @IsOptional() @IsIn(['dueAt', '-dueAt', 'createdAt', '-createdAt', 'priority', '-priority', 'code', '-code', 'progress', '-progress', 'handover', '-invoicedAt', 'group']) sort?: string;
}
