import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { spawn } from 'child_process';
import { promises as fs } from 'fs';
import * as path from 'path';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Sao lưu: pg_dump (định dạng custom) + nén thư mục tệp đính kèm.
 * Khôi phục thực hiện bằng script scripts/restore.sh (không cho phép qua web để tránh mất dữ liệu ngoài ý muốn).
 */
@Injectable()
export class BackupService {
  private logger = new Logger('Backup');
  private dir = path.resolve(process.env.BACKUP_DIR || './backups');
  private storage = path.resolve(process.env.STORAGE_DIR || './storage');
  constructor(private prisma: PrismaService) {}

  private run(cmd: string, args: string[], env: NodeJS.ProcessEnv = process.env) {
    return new Promise<void>((resolve, reject) => {
      const p = spawn(cmd, args, { env });
      let err = '';
      p.stderr.on('data', (d) => (err += d));
      p.on('error', reject);
      p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err || `${cmd} exit ${code}`))));
    });
  }

  @Cron('0 2 * * *', { timeZone: 'Asia/Ho_Chi_Minh' })
  async nightly() {
    if (process.env.DISABLE_SCHEDULER === 'true') return;
    await this.create(null).catch((e) => this.logger.error(`Sao lưu tự động lỗi: ${e.message}`));
    await this.prune(14);
  }

  async create(userId: string | null) {
    const job = await this.prisma.backupJob.create({ data: { status: 'RUNNING', createdBy: userId } });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const folder = path.join(this.dir, stamp);
    try {
      await fs.mkdir(folder, { recursive: true });
      await this.run('pg_dump', ['--format=custom', '--no-owner', '--file', path.join(folder, 'database.dump'), process.env.DATABASE_URL!.split('?')[0]]);
      await fs.mkdir(this.storage, { recursive: true });
      await this.run('tar', ['-czf', path.join(folder, 'storage.tar.gz'), '-C', this.storage, '.']);
      const size = (await fs.stat(path.join(folder, 'database.dump'))).size + (await fs.stat(path.join(folder, 'storage.tar.gz'))).size;
      return await this.prisma.backupJob.update({ where: { id: job.id }, data: { status: 'SUCCESS', finishedAt: new Date(), filePath: folder, sizeBytes: BigInt(size) } });
    } catch (e) {
      await this.prisma.backupJob.update({ where: { id: job.id }, data: { status: 'FAILED', finishedAt: new Date(), error: (e as Error).message.slice(0, 1000) } });
      throw e;
    }
  }

  async prune(keepDays: number) {
    const old = await this.prisma.backupJob.findMany({ where: { startedAt: { lt: new Date(Date.now() - keepDays * 86400000) }, status: 'SUCCESS' } });
    for (const j of old) {
      if (j.filePath?.startsWith(this.dir)) await fs.rm(j.filePath, { recursive: true, force: true });
      await this.prisma.backupJob.update({ where: { id: j.id }, data: { status: 'PRUNED' } });
    }
  }

  async list() {
    const rows = await this.prisma.backupJob.findMany({ orderBy: { startedAt: 'desc' }, take: 50 });
    return rows.map((r) => ({ ...r, sizeBytes: r.sizeBytes ? Number(r.sizeBytes) : null }));
  }
}
