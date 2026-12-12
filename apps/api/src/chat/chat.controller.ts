import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { createReadStream } from 'fs';
import { memoryStorage } from 'multer';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta } from '../common/decorators';
import { badRequest } from '../common/errors';
import { AddMembersDto, CreateRoomDto, MessagesQuery, MyKeyDto, RenameRoomDto, RotateDto, SendMessageDto, ShareKeysDto } from './chat.dto';
import { ChatService, chatMaxFileBytes } from './chat.service';

/** Tin nhắn nội bộ. Không có endpoint quản trị: không ai xem được phòng mình không tham gia. */
@Controller('chat')
export class ChatController {
  constructor(private chat: ChatService) {}

  @Get('keys/me')
  myKey(@CurrentUser() u: AuthUser) {
    return this.chat.myKey(u).then((k) => k ?? { keyId: null });
  }

  @Put('keys/me')
  saveMyKey(@Body() dto: MyKeyDto, @CurrentUser() u: AuthUser) {
    return this.chat.saveMyKey(u, dto);
  }

  @Get('public-keys')
  publicKeys(@Query('userIds') ids?: string) {
    const list = (ids ?? '').split(',').filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 300);
    if (!list.length) throw badRequest('Thiếu danh sách người dùng');
    return this.chat.publicKeys(list);
  }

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

  /** Tải lên tệp đã mã hóa (máy chủ chỉ nhận dữ liệu đã mã hóa, không biết tên hay loại tệp) */
  @Post('rooms/:id/attachments')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: chatMaxFileBytes() + 64, files: 1 } }))
  upload(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File, @CurrentUser() u: AuthUser) {
    return this.chat.uploadAttachment(u, id, file);
  }

  @Get('rooms/:id/attachments/:aid')
  async download(@Param('id', ParseUUIDPipe) id: string, @Param('aid', ParseUUIDPipe) aid: string, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const file = await this.chat.attachmentFile(u, id, aid);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const stream = createReadStream(file);
    stream.on('error', () => res.status(404).end());
    stream.pipe(res);
  }

  @Get('rooms/:id/messages')
  messages(@Param('id', ParseUUIDPipe) id: string, @Query() q: MessagesQuery, @CurrentUser() u: AuthUser) {
    return this.chat.messages(u, id, q);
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

  @Post('rooms/:id/rotate')
  @HttpCode(200)
  rotate(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RotateDto, @CurrentUser() u: AuthUser) {
    return this.chat.rotate(u, id, dto);
  }

  @Get('rooms/:id/key-requests')
  keyRequests(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return this.chat.keyRequests(u, id);
  }

  @Post('rooms/:id/keys')
  @HttpCode(200)
  shareKeys(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ShareKeysDto, @CurrentUser() u: AuthUser) {
    return this.chat.shareKeys(u, id, dto);
  }
}
