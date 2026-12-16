import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta } from '../common/decorators';
import { AddMembersDto, CreateRoomDto, LibraryQuery, MessagesQuery, RenameRoomDto, SendMessageDto } from './chat.dto';
import { ChatService, chatMaxFileBytes } from './chat.service';

/** Tin nhắn nội bộ. Không có endpoint quản trị: không ai xem được phòng mình không tham gia. */
@Controller('chat')
export class ChatController {
  constructor(private chat: ChatService) {}

  @Get('unread')
  unread(@CurrentUser() u: AuthUser) {
    return this.chat.unreadTotal(u);
  }

  @Get('rooms')
  rooms(@CurrentUser() u: AuthUser) {
    return this.chat.listRooms(u);
  }

  @Post('rooms')
  create(@Body() dto: CreateRoomDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    return this.chat.createRoom(u, dto, meta);
  }

  @Get('rooms/:id')
  room(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return this.chat.getRoom(u, id);
  }

  @Put('rooms/:id')
  rename(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RenameRoomDto, @CurrentUser() u: AuthUser) {
    return this.chat.rename(u, id, dto.name);
  }

  /** Giới hạn tệp đính kèm cho giao diện */
  @Get('limits')
  limits() {
    return { maxFileBytes: chatMaxFileBytes(), maxFilesPerMessage: 10 };
  }

  /** Tải lên tệp đính kèm; máy chủ mã hóa trước khi lưu xuống đĩa */
  @Post('rooms/:id/attachments')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: chatMaxFileBytes(), files: 1 } }))
  upload(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File, @CurrentUser() u: AuthUser) {
    return this.chat.uploadAttachment(u, id, file);
  }

  @Get('rooms/:id/attachments/:aid')
  async download(@Param('id', ParseUUIDPipe) id: string, @Param('aid', ParseUUIDPipe) aid: string, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const data = await this.chat.attachmentFile(u, id, aid);
    // Luôn trả dạng nhị phân để trình duyệt không tự chạy nội dung; giao diện tự gắn loại tệp khi hiển thị
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(data);
  }

  @Get('rooms/:id/messages')
  messages(@Param('id', ParseUUIDPipe) id: string, @Query() q: MessagesQuery, @CurrentUser() u: AuthUser) {
    return this.chat.messages(u, id, q);
  }

  /** Kho lưu trữ: ảnh, tệp, link đã gửi trong cuộc trò chuyện (mới nhất trước) */
  @Get('rooms/:id/library')
  library(@Param('id', ParseUUIDPipe) id: string, @Query() q: LibraryQuery, @CurrentUser() u: AuthUser) {
    return this.chat.library(u, id, q);
  }

  @Post('rooms/:id/messages')
  send(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SendMessageDto, @CurrentUser() u: AuthUser) {
    return this.chat.send(u, id, dto);
  }

  @Post('rooms/:id/messages/:mid/recall')
  @HttpCode(200)
  recall(@Param('id', ParseUUIDPipe) id: string, @Param('mid', ParseUUIDPipe) mid: string, @CurrentUser() u: AuthUser) {
    return this.chat.recall(u, id, mid);
  }

  @Post('rooms/:id/read')
  @HttpCode(200)
  read(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return this.chat.markRead(u, id);
  }

  @Post('rooms/:id/members')
  addMembers(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AddMembersDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    return this.chat.addMembers(u, id, dto, meta);
  }

  @Delete('rooms/:id/members/:userId')
  removeMember(@Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    return this.chat.removeMember(u, id, userId, meta);
  }
}
