import clsx from 'clsx';
import { ChevronRight, ClipboardList } from 'lucide-react';
import { Link } from 'react-router';
import type { TaskRef } from '../lib/chat';
import { fDateTime, STATUS } from '../lib/format';
import type { TaskStatus } from '../lib/types';

export const taskLabel = (k: TaskRef) => `[Công việc] ${k.code} ${k.title}`;

/**
 * Thẻ công việc trong tin nhắn. Nội dung là bản chụp lúc gửi; bấm để mở công việc.
 * Người nhận không có quyền xem thì trang công việc sẽ báo không có quyền (máy chủ kiểm tra).
 */
export function TaskCard({ task, mine }: { task: TaskRef; mine: boolean }) {
  const st = STATUS[task.status as TaskStatus];
  return (
    <Link
      to={`/tasks/${task.id}`}
      className={clsx(
        'flex w-72 max-w-full items-start gap-3 rounded-xl p-3 text-left transition-colors duration-150',
        mine ? 'bg-white/10 hover:bg-white/15' : 'bg-paper ring-1 ring-line hover:bg-ink-50',
      )}
      aria-label={`Mở công việc ${task.code}: ${task.title}`}
    >
      <span className={clsx('grid size-9 shrink-0 place-items-center rounded-lg', mine ? 'bg-white/15' : 'bg-white ring-1 ring-line text-ink')}>
        <ClipboardList className="size-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className={clsx('block text-xs tabular', mine ? 'text-white/70' : 'text-muted')}>{task.code}</span>
        <span className="line-clamp-2 block text-sm font-semibold leading-snug">{task.title}</span>
        <span className={clsx('mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs', mine ? 'text-white/75' : 'text-muted')}>
          {st && (
            <span className="inline-flex items-center gap-1">
              <span className={clsx('size-1.5 rounded-full', st.dot)} aria-hidden />
              {st.label}
            </span>
          )}
          {task.dueAt && <span>Hạn {fDateTime(task.dueAt)}</span>}
        </span>
      </span>
      <ChevronRight className="mt-2 size-4 shrink-0 opacity-60" aria-hidden />
    </Link>
  );
}
