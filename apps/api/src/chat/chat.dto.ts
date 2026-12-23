import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';

export class CreateRoomDto {
  @IsIn(['DIRECT', 'GROUP']) type: 'DIRECT' | 'GROUP';
  @IsOptional() @IsString() @MinLength(1) @MaxLength(100) name?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @IsUUID('all', { each: true }) memberIds: string[];
}

export class RenameRoomDto {
  @IsString() @MinLength(1) @MaxLength(100) name: string;
}

export class AddMembersDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @IsUUID('all', { each: true }) userIds: string[];
}

/** Tệp đính kèm đã tải lên trước đó; tên và loại tệp do trình duyệt cung cấp */
export class AttachmentRefDto {
  @IsUUID() id: string;
  @IsString() @MinLength(1) @MaxLength(200) name: string;
  @IsString() @MaxLength(100) type: string;
  @IsOptional() @IsInt() @Min(1) @Max(20000) w?: number;
  @IsOptional() @IsInt() @Min(1) @Max(20000) h?: number;
}

export class SendMessageDto {
  @IsOptional() @IsString() @MaxLength(10000) text?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => AttachmentRefDto) attachments?: AttachmentRefDto[];
  /** Gửi nhanh một công việc: máy chủ tự lấy mã, tên, trạng thái và kiểm tra người gửi có quyền xem */
  @IsOptional() @IsUUID() taskId?: string;
}

export class MessagesQuery {
  @IsOptional() @IsDateString() before?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 50;
}

/** Kho lưu trữ của cuộc trò chuyện: ảnh, tệp hoặc link đã gửi */
export class LibraryQuery {
  @IsIn(['media', 'file', 'link']) kind: 'media' | 'file' | 'link';
  /** Tìm theo tên tệp, hoặc theo địa chỉ/nội dung tin nhắn có link */
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsUUID() senderId?: string;
  @IsOptional() @IsDateString() before?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 60;
}
