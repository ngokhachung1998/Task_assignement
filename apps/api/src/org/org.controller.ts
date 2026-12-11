import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { IsArray, IsBoolean, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta, RequirePermission } from '../common/decorators';
import { badRequest, conflict, notFound } from '../common/errors';
import { P } from '../common/permissions';
import { PrismaService } from '../prisma/prisma.service';

class DeptDto {
  @IsString() @MinLength(1) @MaxLength(30) code: string;
  @IsString() @MinLength(2) @MaxLength(150) name: string;
  @IsOptional() @IsUUID() parentId?: string | null;
  @IsOptional() @IsUUID() managerId?: string | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
class TeamDto {
  @IsString() @MinLength(2) @MaxLength(150) name: string;
  @IsOptional() @IsUUID() departmentId?: string | null;
  @IsOptional() @IsUUID() leaderId?: string | null;
  @IsArray() @IsUUID('all', { each: true }) memberIds: string[];
}
class PositionDto {
  @IsString() @MinLength(2) @MaxLength(100) name: string;
  @IsInt() @Min(1) @Max(20) level: number;
}

@Controller()
export class OrgController {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  // ---------- Phòng ban ----------
  @Get('departments')
  async departments() {
    const rows = await this.prisma.department.findMany({
      orderBy: [{ name: 'asc' }],
      include: { manager: { select: { id: true, fullName: true } }, _count: { select: { users: { where: { employmentStatus: 'WORKING' } }, children: true } } },
    });
    return rows.map(({ _count, ...d }) => ({ ...d, memberCount: _count.users, childCount: _count.children }));
  }

  /** Sơ đồ tổ chức dạng cây */
  @Get('departments/org-chart')
  async orgChart() {
    const depts = await this.prisma.department.findMany({
      where: { isActive: true },
      include: {
        manager: { select: { id: true, fullName: true, position: { select: { name: true } } } },
        users: { where: { employmentStatus: 'WORKING' }, select: { id: true, fullName: true, position: { select: { name: true, level: true } } } },
      },
      orderBy: { name: 'asc' },
    });
    type Node = (typeof depts)[number] & { children: Node[] };
    const map = new Map<string, Node>(depts.map((d) => [d.id, { ...d, children: [] }]));
    const roots: Node[] = [];
    for (const n of map.values()) (n.parentId && map.get(n.parentId) ? map.get(n.parentId)!.children : roots).push(n);
    return roots;
  }

  private async assertNoCycle(id: string, parentId: string | null | undefined) {
    let cur = parentId;
    while (cur) {
      if (cur === id) throw badRequest('Phòng ban cha không hợp lệ (tạo vòng lặp)');
      const p = await this.prisma.department.findUnique({ where: { id: cur }, select: { parentId: true } });
      cur = p?.parentId;
    }
  }

  @RequirePermission(P.ORG_MANAGE)
  @Post('departments')
  async createDept(@Body() dto: DeptDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const d = await this.prisma.department.create({ data: { ...dto, code: dto.code.toUpperCase() } });
    await this.audit.log({ actorId: u.id, action: 'department.create', entityType: 'department', entityId: d.id, after: dto, meta });
    return d;
  }

  @RequirePermission(P.ORG_MANAGE)
  @Put('departments/:id')
  async updateDept(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DeptDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const before = await this.prisma.department.findUnique({ where: { id } });
    if (!before) throw notFound('Không tìm thấy phòng ban');
    await this.assertNoCycle(id, dto.parentId);
    const d = await this.prisma.department.update({ where: { id }, data: { ...dto, code: dto.code.toUpperCase() } });
    await this.audit.log({ actorId: u.id, action: 'department.update', entityType: 'department', entityId: id, before, after: dto, meta });
    return d;
  }

  @RequirePermission(P.ORG_MANAGE)
  @Delete('departments/:id')
  async deleteDept(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const d = await this.prisma.department.findUnique({ where: { id }, include: { _count: { select: { users: true, children: true, tasks: true } } } });
    if (!d) throw notFound('Không tìm thấy phòng ban');
    if (d._count.users || d._count.children || d._count.tasks)
      throw conflict('Phòng ban còn nhân viên, phòng ban con hoặc công việc. Hãy chuyển sang "Ngừng hoạt động" thay vì xóa.', 'IN_USE');
    await this.prisma.department.delete({ where: { id } });
    await this.audit.log({ actorId: u.id, action: 'department.delete', entityType: 'department', entityId: id, before: d, meta });
    return { ok: true };
  }

  // ---------- Nhóm ----------
  @Get('teams')
  teams() {
    return this.prisma.team.findMany({
      orderBy: { name: 'asc' },
      include: {
        department: { select: { id: true, name: true } },
        leader: { select: { id: true, fullName: true } },
        members: { include: { user: { select: { id: true, fullName: true } } } },
      },
    });
  }

  @RequirePermission(P.ORG_MANAGE)
  @Post('teams')
  async createTeam(@Body() dto: TeamDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const { memberIds, ...rest } = dto;
    const t = await this.prisma.team.create({ data: { ...rest, members: { create: [...new Set(memberIds)].map((userId) => ({ userId })) } } });
    await this.audit.log({ actorId: u.id, action: 'team.create', entityType: 'team', entityId: t.id, after: dto, meta });
    return t;
  }

  @RequirePermission(P.ORG_MANAGE)
  @Put('teams/:id')
  async updateTeam(@Param('id', ParseUUIDPipe) id: string, @Body() dto: TeamDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const { memberIds, ...rest } = dto;
    const t = await this.prisma.$transaction(async (tx) => {
      await tx.teamMember.deleteMany({ where: { teamId: id } });
      return tx.team.update({ where: { id }, data: { ...rest, members: { create: [...new Set(memberIds)].map((userId) => ({ userId })) } } });
    });
    await this.audit.log({ actorId: u.id, action: 'team.update', entityType: 'team', entityId: id, after: dto, meta });
    return t;
  }

  @RequirePermission(P.ORG_MANAGE)
  @Delete('teams/:id')
  async deleteTeam(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    await this.prisma.team.delete({ where: { id } });
    await this.audit.log({ actorId: u.id, action: 'team.delete', entityType: 'team', entityId: id, meta });
    return { ok: true };
  }

  // ---------- Chức vụ ----------
  @Get('positions')
  positions() {
    return this.prisma.position.findMany({ orderBy: [{ level: 'desc' }, { name: 'asc' }], include: { _count: { select: { users: true } } } });
  }

  @RequirePermission(P.ORG_MANAGE)
  @Post('positions')
  async createPosition(@Body() dto: PositionDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const p = await this.prisma.position.create({ data: dto });
    await this.audit.log({ actorId: u.id, action: 'position.create', entityType: 'position', entityId: p.id, after: dto, meta });
    return p;
  }

  @RequirePermission(P.ORG_MANAGE)
  @Put('positions/:id')
  async updatePosition(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PositionDto, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const p = await this.prisma.position.update({ where: { id }, data: dto });
    await this.audit.log({ actorId: u.id, action: 'position.update', entityType: 'position', entityId: id, after: dto, meta });
    return p;
  }

  @RequirePermission(P.ORG_MANAGE)
  @Delete('positions/:id')
  async deletePosition(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser, @ReqMeta() meta: RequestMeta) {
    const n = await this.prisma.user.count({ where: { positionId: id } });
    if (n) throw conflict('Chức vụ đang được gán cho nhân viên', 'IN_USE');
    await this.prisma.position.delete({ where: { id } });
    await this.audit.log({ actorId: u.id, action: 'position.delete', entityType: 'position', entityId: id, meta });
    return { ok: true };
  }
}
