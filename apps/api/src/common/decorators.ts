import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { PermissionCode } from './permissions';

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const REQUIRED_PERMS = 'requiredPerms';
/** Yêu cầu người dùng có ít nhất một trong các quyền liệt kê */
export const RequirePermission = (...perms: PermissionCode[]) => SetMetadata(REQUIRED_PERMS, perms);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  return ctx.switchToHttp().getRequest().user;
});

export const ReqMeta = createParamDecorator((_: unknown, ctx: ExecutionContext) => {
  const req = ctx.switchToHttp().getRequest();
  return { ip: req.ip as string, userAgent: req.headers['user-agent'] as string | undefined, requestId: req.requestId as string };
});
export interface RequestMeta {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}
