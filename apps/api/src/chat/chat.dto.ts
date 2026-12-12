import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';

/** Khóa phòng đã được trình duyệt mã hóa cho một thành viên (máy chủ không giải mã được) */
export class WrappedKeyDto {
  @IsUUID() userId: string;
  @IsUUID() keyId: string;
  @IsString() @MaxLength(400) wrappedKey: string;
  @IsString() @MaxLength(64) iv: string;
  @IsObject() ephemeralPublicKey: Record<string, unknown>;
}
export class VersionedKeyDto extends WrappedKeyDto {
  @IsInt() @Min(1) version: number;
}

export class MyKeyDto {
  @IsUUID() keyId: string;
  @IsObject() publicKey: Record<string, unknown>;
  @IsString() @MaxLength(4000) wrappedPrivateKey: string;
  @IsString() @MaxLength(64) salt: string;
  @IsString() @MaxLength(64) iv: string;
}

export class CreateRoomDto {
  @IsIn(['DIRECT', 'GROUP']) type: 'DIRECT' | 'GROUP';
  @IsOptional() @IsString() @MinLength(1) @MaxLength(100) name?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @IsUUID('all', { each: true }) memberIds: string[];
  @IsArray() @ValidateNested({ each: true }) @Type(() => WrappedKeyDto) keys: WrappedKeyDto[];
}

export class RenameRoomDto {
  @IsString() @MinLength(1) @MaxLength(100) name: string;
}

export class AddMembersDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @IsUUID('all', { each: true }) userIds: string[];
  @IsArray() @ValidateNested({ each: true }) @Type(() => WrappedKeyDto) keys: WrappedKeyDto[];
}

export class RotateDto {
  @IsInt() @Min(2) version: number;
  @IsArray() @ValidateNested({ each: true }) @Type(() => WrappedKeyDto) keys: WrappedKeyDto[];
}

export class ShareKeysDto {
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => VersionedKeyDto) keys: VersionedKeyDto[];
}

export class SendMessageDto {
  @IsInt() @Min(1) keyVersion: number;
  @IsString() @MaxLength(64) iv: string;
  @IsString() @MinLength(1) @MaxLength(70000) ciphertext: string;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsUUID('4', { each: true }) attachmentIds?: string[];
}

export class MessagesQuery {
  @IsOptional() @IsDateString() before?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 50;
}
