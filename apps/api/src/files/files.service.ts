import { Injectable } from '@nestjs/common';
import { DocumentCategory } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { createReadStream, promises as fs } from 'fs';
import * as path from 'path';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth-user';
import { RequestMeta } from '../common/decorators';
import { badRequest, forbidden, notFound } from '../common/errors';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { OrdersService } from '../orders/orders.service';
import { TaskAccessService } from '../tasks/task-access.service';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const FileType = require('file-type');

/** Định dạng được nhận diện bằng nội dung (magic bytes) chấp nhận được cho mỗi đuôi tệp */
const SIGNATURES: Record<string, string[]> = {
  pdf: ['pdf'],
  png: ['png'],
  jpg: ['jpg'],
  jpeg: ['jpg'],
  gif: ['gif'],
  webp: ['webp'],
  // Tệp nén chứa thư mục tài liệu Office hoặc gói ODF/EPUB có thể bị nhận diện thành loại tương ứng; vẫn là tệp zip hợp lệ
  zip: ['zip', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub'],
  rar: ['rar'],
  '7z': ['7z'],
  docx: ['docx', 'zip'],
  xlsx: ['xlsx', 'zip'],
  pptx: ['pptx', 'zip'],
  doc: ['cfb'],
  xls: ['cfb'],
  ppt: ['cfb'],
};
const TEXT_EXT = ['txt', 'csv', 'md', 'json', 'xml'];
const DANGEROUS = ['exe', 'elf', 'msi', 'dmg', 'mach', 'deb', 'rpm', 'apk', 'cab', 'swf', 'class', 'wasm'];
const PREVIEWABLE: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
/** Word/Excel mới được dựng bản xem trước ngay trên trình duyệt; máy chủ vẫn gửi dạng tải về (octet-stream) */
const CLIENT_PREVIEW = ['docx', 'xlsx'];
const isPreviewable = (name: string) => {
  const ext = path.extname(name).slice(1).toLowerCase();
  return !!PREVIEWABLE[ext] || CLIENT_PREVIEW.includes(ext);
};

export interface UploadInput {
  category: DocumentCategory;
  title?: string;
  documentId?: string;
  requirementId?: string;
  parentId?: string;
  note?: string;
  draftInvoice?: string;
  signedInvoice?: string;
}

@Injectable()
export class FilesService {
  private root = path.resolve(process.env.STORAGE_DIR || './storage');
  constructor(private prisma: PrismaService, private access: TaskAccessService, private settings: SettingsService, private audit: AuditService, private notifications: NotificationsService, private orders: OrdersService) {}

  private async sha256(file: string) {
    const h = createHash('sha256');
    await new Promise<void>((res, rej) => createReadStream(file).on('data', (d) => h.update(d)).on('end', () => res()).on('error', rej));
    return h.digest('hex');
  }

  async validateFile(file: Express.Multer.File) {
    const cfg = await this.settings.get('files');
    const original = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const ext = path.extname(original).slice(1).toLowerCase();
    if (!ext || !cfg.allowedExtensions.includes(ext)) throw badRequest(`Định dạng .${ext || '?'} không được phép. Cho phép: ${cfg.allowedExtensions.join(', ')}`, 'FILE_TYPE');
    if (file.size > cfg.maxSizeMb * 1024 * 1024) throw badRequest(`Tệp vượt quá dung lượng cho phép (${cfg.maxSizeMb} MB)`, 'FILE_TOO_LARGE');
    if (file.size === 0) throw badRequest('Tệp rỗng', 'FILE_EMPTY');
    const detected: { ext: string; mime: string } | undefined = await FileType.fromFile(file.path);
    if (detected && DANGEROUS.includes(detected.ext)) throw badRequest('Tệp có nội dung thực thi, không được phép tải lên', 'FILE_DANGEROUS');
    const expected = SIGNATURES[ext];
    if (expected) {
      if (!detected || !expected.includes(detected.ext)) throw badRequest(`Nội dung tệp không khớp với định dạng .${ext}`, 'FILE_MISMATCH');
    } else if (TEXT_EXT.includes(ext) && detected) {
      throw badRequest(`Nội dung tệp không khớp với định dạng .${ext}`, 'FILE_MISMATCH');
    }
    return { original, ext, mime: detected?.mime ?? (TEXT_EXT.includes(ext) ? 'text/plain' : 'application/octet-stream') };
  }

  async upload(user: AuthUser, taskId: string, file: Express.Multer.File | undefined, input: UploadInput, meta: RequestMeta) {
    if (!file) throw badRequest('Vui lòng chọn tệp');
    try {
      const acc = await this.access.load(user, taskId);
      let category = input.category;
      let doc = input.documentId ? await this.prisma.document.findUnique({ where: { id: input.documentId } }) : null;
      if (input.documentId) {
        if (!doc || doc.taskId !== taskId || doc.deletedAt) throw notFound('Không tìm thấy tài liệu');
        category = doc.category;
      }
      // Hồ sơ bổ sung: luôn gắn vào tài liệu gốc (một cấp), cùng nhóm tài liệu
      let parent: { id: string; title: string; createdBy: string; category: DocumentCategory } | null = null;
      const parentId = doc?.parentId ?? (input.documentId ? null : input.parentId);
      if (parentId) {
        const p = await this.prisma.document.findUnique({ where: { id: parentId } });
        if (!p || p.taskId !== taskId || p.deletedAt) throw notFound('Không tìm thấy tài liệu gốc');
        const root = p.parentId ? await this.prisma.document.findUnique({ where: { id: p.parentId } }) : p;
        if (!root || root.deletedAt) throw notFound('Không tìm thấy tài liệu gốc');
        parent = root;
        category = root.category;
      }
      const draftInvoice = input.draftInvoice === 'true' || input.draftInvoice === '1' || (!!doc?.isDraftInvoice && !parent);
      const signedInvoice = input.signedInvoice === 'true' || input.signedInvoice === '1';
      if (signedInvoice && (draftInvoice || category !== 'EXECUTION' || parent || doc)) throw badRequest('Hóa đơn đã ký tải lên thành tài liệu thực hiện mới');
      const allowed =
        (signedInvoice && acc.can.invoice) ||
        (draftInvoice && category === 'EXECUTION' && !parent && acc.can.uploadDraftInvoice) ||
        (category === 'ASSIGNMENT' && acc.can.uploadAssignment) ||
        (category === 'EXECUTION' && acc.can.uploadExecution) ||
        (category === 'ACCEPTANCE' && acc.can.uploadAcceptance) ||
        (!!parent && acc.can.supplement);
      if (!allowed) throw forbidden('Bạn không có quyền tải lên loại tài liệu này ở trạng thái hiện tại');
      if (draftInvoice && (category !== 'EXECUTION' || !acc.task.orderStage || parent || (doc && !doc.isDraftInvoice)))
        throw badRequest('Chỉ đánh dấu hóa đơn nháp khi tải tài liệu thực hiện của việc có khách hàng');
      if (input.requirementId) {
        const req = await this.prisma.taskTypeRequiredDocument.findUnique({ where: { id: input.requirementId } });
        if (!req || req.taskTypeId !== acc.task.taskTypeId || req.category !== category) throw badRequest('Yêu cầu tài liệu không hợp lệ');
      }
      const info = await this.validateFile(file);
      const sha = await this.sha256(file.path);
      const now = new Date();
      const key = path.join(String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), randomUUID());
      await fs.mkdir(path.join(this.root, path.dirname(key)), { recursive: true });
      await fs.copyFile(file.path, path.join(this.root, key));

      const version = await this.prisma.$transaction(async (tx) => {
        if (!doc) {
          doc = await tx.document.create({
            data: { taskId, category, title: input.title?.trim() || info.original, createdBy: user.id, requirementId: parent ? undefined : input.requirementId, parentId: parent?.id, isDraftInvoice: draftInvoice, isSignedInvoice: signedInvoice },
          });
        }
        const last = await tx.documentVersion.findFirst({ where: { documentId: doc.id }, orderBy: { versionNo: 'desc' } });
        const v = await tx.documentVersion.create({
          data: {
            documentId: doc.id,
            versionNo: (last?.versionNo ?? 0) + 1,
            originalName: info.original,
            storageKey: key,
            mimeType: info.mime,
            sizeBytes: file.size,
            sha256: sha,
            note: input.note,
            uploadedBy: user.id,
          },
        });
        await tx.document.update({ where: { id: doc.id }, data: { currentVersionId: v.id } });
        if (draftInvoice) await this.orders.onDraftChanged(tx, taskId, user.id, true);
        await this.audit.log(
          { actorId: user.id, action: 'document.upload', entityType: 'document', entityId: doc.id, taskId, after: { name: info.original, version: v.versionNo, category, size: file.size, sha256: sha, ...(parent ? { supplementOf: parent.title } : {}), ...(draftInvoice ? { draftInvoice: true } : {}) }, meta },
          tx,
        );
        return v;
      });
      if (draftInvoice) await this.orders.notifyDraftUploaded(taskId, user.id, info.original);
      if (parent && version.versionNo === 1) {
        // Báo cho người tải tài liệu gốc và những người đã góp ý tài liệu đó
        const commenters = await this.prisma.taskComment.findMany({ where: { documentId: parent.id, deletedAt: null }, select: { userId: true } });
        await this.notifications.notify([parent.createdBy, acc.task.assignerId, ...commenters.map((c) => c.userId)], {
          type: 'TASK_COMMENT',
          title: `${user.fullName} bổ sung hồ sơ cho tài liệu "${parent.title}" trong ${acc.task.code}`,
          body: info.original,
          taskId,
          actorId: user.id,
        });
      }
      return { documentId: doc!.id, versionId: version.id, versionNo: version.versionNo, originalName: version.originalName };
    } finally {
      await fs.unlink(file.path).catch(() => undefined);
    }
  }

  async list(user: AuthUser, taskId: string) {
    await this.access.load(user, taskId);
    const docs = await this.prisma.document.findMany({
      where: { taskId, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      include: { versions: { orderBy: { versionNo: 'desc' } } },
    });
    const ids = [...new Set(docs.flatMap((d) => d.versions.map((v) => v.uploadedBy)))];
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
    return docs.map((d) => ({
      ...d,
      versions: d.versions.map(({ storageKey, ...v }) => ({
        ...v,
        uploadedByName: names.get(v.uploadedBy),
        previewable: isPreviewable(v.originalName),
        locked: !!v.submissionId,
      })),
    }));
  }

  /** Mở tệp để tải xuống: kiểm tra quyền xem công việc chứa tài liệu */
  async open(user: AuthUser, versionId: string, inline: boolean, meta: RequestMeta) {
    const v = await this.prisma.documentVersion.findUnique({ where: { id: versionId }, include: { document: true } });
    if (!v || v.document.deletedAt) throw notFound('Không tìm thấy tệp');
    await this.access.load(user, v.document.taskId);
    const full = path.join(this.root, v.storageKey);
    if (!full.startsWith(this.root)) throw notFound('Không tìm thấy tệp');
    try {
      await fs.access(full);
    } catch {
      throw notFound('Tệp không còn trên máy chủ');
    }
    const ext = path.extname(v.originalName).slice(1).toLowerCase();
    const canInline = inline && !!PREVIEWABLE[ext];
    const isPreview = inline && isPreviewable(v.originalName);
    await this.audit.log({ actorId: user.id, action: isPreview ? 'document.preview' : 'document.download', entityType: 'document_version', entityId: v.id, taskId: v.document.taskId, meta });
    return { path: full, name: v.originalName, mime: canInline ? PREVIEWABLE[ext] : 'application/octet-stream', inline: canInline, size: v.sizeBytes };
  }

  async remove(user: AuthUser, documentId: string, meta: RequestMeta) {
    const doc = await this.prisma.document.findUnique({ where: { id: documentId }, include: { versions: true } });
    if (!doc || doc.deletedAt) throw notFound('Không tìm thấy tài liệu');
    const acc = await this.access.load(user, doc.taskId);
    if (doc.versions.some((v) => v.submissionId)) throw forbidden('Tài liệu đã nằm trong một lần nộp kết quả, không thể xóa (chỉ được thêm phiên bản mới)');
    if (doc.createdBy !== user.id && !acc.can.edit) throw forbidden('Chỉ người tải lên hoặc người giao việc được xóa tài liệu');
    if (acc.task.invoiceDocumentId === documentId) throw forbidden('Đây là hóa đơn đã ký của việc. Muốn thay, hãy hoàn tác hoặc báo hóa đơn sai trước');
    const now = new Date();
    // Xóa tài liệu gốc thì hồ sơ bổ sung bên dưới (chưa nộp nghiệm thu) cũng bị xóa
    await this.prisma.$transaction(async (tx) => {
      await tx.document.updateMany({ where: { OR: [{ id: documentId }, { parentId: documentId, versions: { none: { submissionId: { not: null } } } }], deletedAt: null }, data: { deletedAt: now } });
      // Xóa bản nháp đã duyệt: cần duyệt lại bản nháp còn lại / bản mới
      if (doc.isDraftInvoice) await this.orders.onDraftChanged(tx, doc.taskId, user.id, false);
    });
    await this.audit.log({ actorId: user.id, action: 'document.delete', entityType: 'document', entityId: documentId, taskId: doc.taskId, before: { title: doc.title }, meta });
    return { ok: true };
  }
}
