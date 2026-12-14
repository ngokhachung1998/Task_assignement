import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { DocumentCategory } from '@prisma/client';
import { IsEnum, IsOptional, IsString, IsUUID, MaxLength, IsIn } from 'class-validator';
import type { Response } from 'express';
import { createReadStream } from 'fs';
import { diskStorage } from 'multer';
import * as os from 'os';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta } from '../common/decorators';
import { FilesService } from './files.service';

class UploadDto {
  @IsEnum(DocumentCategory) category: DocumentCategory;
  @IsOptional() @IsString() @MaxLength(255) title?: string;
  @IsOptional() @IsUUID() documentId?: string;
  @IsOptional() @IsUUID() requirementId?: string;
  /** Bổ sung hồ sơ nằm dưới tài liệu này */
  @IsOptional() @IsUUID() parentId?: string;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
  /** Đơn hàng: đánh dấu tài liệu thực hiện là hóa đơn nháp chờ ký ("true"/"1") */
  @IsOptional() @IsIn(['true', 'false', '1', '0']) draftInvoice?: string;
  @IsOptional() @IsIn(['true', 'false', '1', '0']) signedInvoice?: string;
}

@Controller()
export class FilesController {
  constructor(private files: FilesService) {}

  @Get('tasks/:id/documents')
  list(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return this.files.list(u, id);
  }

  @Post('tasks/:id/documents')
  @UseInterceptors(FileInterceptor('file', { storage: diskStorage({ destination: os.tmpdir() }), limits: { fileSize: 500 * 1024 * 1024, files: 1 } }))
  upload(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: UploadDto,
    @CurrentUser() u: AuthUser,
    @ReqMeta() m: RequestMeta,
  ) {
    return this.files.upload(u, id, file, dto, m);
  }

  @Get('documents/versions/:vid/download')
  async download(@Param('vid', ParseUUIDPipe) vid: string, @Query('inline') inline: string, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta, @Res() res: Response) {
    const f = await this.files.open(u, vid, inline === '1', m);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Length', String(f.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `${f.inline ? 'inline' : 'attachment'}; filename="file"; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    createReadStream(f.path).pipe(res);
  }

  @Delete('documents/:id')
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ReqMeta() m: RequestMeta) {
    return this.files.remove(u, id, m);
  }
}
