import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta } from '../common/decorators';
import { badRequest } from '../common/errors';
import { AddMembersDto, CreateRoomDto, MessagesQuery, MyKeyDto, RenameRoomDto, RotateDto, SendMessageDto, ShareKeysDto } from './chat.dto';
import { ChatService } from './chat.service';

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
