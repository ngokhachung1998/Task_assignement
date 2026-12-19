import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  AlertTriangle, ArrowLeft, ArrowLeftRight, Ban, Check, CheckCircle2, CornerDownRight, Download, FilePlus2, MessageSquare, Eye, EyeOff, FileText, Loader2, MessageCircle, Pause, Pencil, Play, RotateCcw, Send, Trash2, Undo2, Upload, X,
} from 'lucide-react';
import { FormEvent, ReactNode, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ShareTaskDialog } from '../components/ShareTaskDialog';
import { Avatar, CustomerTag, Empty, ErrorBox, Field, InvoiceStepBadge, Modal, PriorityTag, Progress, ReasonDialog, Spinner, StatusBadge, Tabs, UserPicker, useToast } from '../components/ui';
import { api, downloadFile } from '../lib/api';
import { OfficePreview, officeKind, type OfficeKind } from '../components/OfficePreview';
import { useAuth } from '../lib/auth';
import { ACTION_LABEL, fDate, fDateTime, fRelative, fSize, invoiceStep, STATUS } from '../lib/format';
import type { TaskStatus, UserLite } from '../lib/types';

type TabKey = 'content' | 'progress' | 'comments' | 'documents' | 'approval' | 'history';
const CAT = { ASSIGNMENT: 'Tài liệu giao việc', EXECUTION: 'Tài liệu thực hiện', ACCEPTANCE: 'Tài liệu nghiệm thu' } as const;
type Cat = keyof typeof CAT;

export function TaskDetailPage() {
  const p = useParams<{ id: string; view: string }>();
  const id = p.id ?? p.view;
  const q = useQuery({ queryKey: ['task', id], queryFn: () => api.get(`/tasks/${id}`) });
  const [tab, setTab] = useState<TabKey>('content');
  const nav = useNavigate();
  // Quay lại trang trước (giữ nguyên bộ lọc, tab); mở trực tiếp bằng link thì về danh sách Công việc
  const back = () => ((window.history.state?.idx ?? 0) > 0 ? nav(-1) : nav('/tasks/assigned'));
  if (q.isLoading) return <Spinner />;
  if (q.error) return <div className="card p-6"><ErrorBox error={q.error} /><Link to="/" className="btn-secondary mt-4">Về Dashboard</Link></div>;
  const t = q.data;
  return (
    <>
    <button type="button" onClick={back} className="btn-ghost mb-3 -ml-2 min-h-9 px-2 text-sm text-muted hover:text-ink"><ArrowLeft className="size-4" /> Quay lại</button>
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-5">
        <header className="card relative overflow-hidden p-5">
          {t.status === 'COMPLETED' && (
            <div className="seal-stamp pointer-events-none absolute right-5 top-5 rounded-md border-[3px] border-seal px-3 py-1 text-center text-seal" aria-label="Đã duyệt">
              <div className="text-lg font-bold leading-none tracking-wide">ĐÃ DUYỆT</div>
              <div className="mt-0.5 text-[10px] tabular">{fDate(t.completedAt)}</div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
            {t.customer && <><Link to={`/tasks/all?customerId=${t.customer.id}`} className="hover:opacity-80"><CustomerTag c={t.customer} full /></Link><span>·</span></>}
            <span className="tabular font-medium">{t.code}</span>
            <span>·</span>
            <span>{t.taskType.name}</span>
            {t.parent && <><span>·</span><Link to={`/tasks/${t.parent.id}`} className="text-sky hover:underline">Thuộc {t.parent.code}</Link></>}
          </div>
          <h1 className="mt-1 pr-28 text-xl font-semibold text-ink">{t.title}</h1>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <StatusBadge status={t.status} rework={t.isRework} />
            <PriorityTag p={t.priority} />
            <InvoiceStepBadge t={t} prefix="Hóa đơn: " />
            {t.isOverdue && <span className="text-sm font-medium text-seal">Quá hạn {fRelative(t.dueAt).replace('trước', '')}</span>}
          </div>
        </header>
        <div className="card px-4 pt-2 pb-4 sm:px-5">
          <Tabs
            tabs={[
              { key: 'content', label: 'Nội dung' },
              { key: 'progress', label: 'Tiến độ' },
              { key: 'comments', label: 'Trao đổi' },
              { key: 'documents', label: 'Tài liệu' },
              { key: 'approval', label: 'Phê duyệt', count: t.submissions.length || undefined },
              { key: 'history', label: 'Lịch sử' },
            ]}
            value={tab}
            onChange={setTab}
          />
          {tab === 'content' && <ContentTab t={t} />}
          {tab === 'progress' && <ProgressTab t={t} />}
          {tab === 'comments' && <CommentsTab t={t} />}
          {tab === 'documents' && <DocumentsTab t={t} />}
          {tab === 'approval' && <ApprovalTab t={t} />}
          {tab === 'history' && <HistoryTab t={t} />}
        </div>
      </div>
      <aside className="space-y-5 xl:sticky xl:top-20 xl:self-start">
        {(t.orderStage || (t.customer && !t.parentTaskId)) && <InvoiceCard t={t} />}
        <ActionsCard t={t} goTab={setTab} />
        <PeopleCard t={t} />
      </aside>
    </div>
    </>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  if (!children) return null;
  return (
    <section className="py-3">
      <h3 className="mb-1 text-sm font-semibold text-muted">{title}</h3>
      <div className="whitespace-pre-wrap break-words">{children}</div>
    </section>
  );
}

function ContentTab({ t }: { t: any }) {
  const fields = t.taskType.fields as any[];
  return (
    <div className="divide-y divide-line">
      <Block title="Nội dung và mô tả">{t.description || <span className="text-muted">Không có mô tả</span>}</Block>
      {t.items?.length > 0 && (
        <section className="py-3">
          <h3 className="mb-2 text-sm font-semibold text-muted">Hàng hóa và phụ kiện</h3>
          <table className="w-full overflow-hidden rounded-md border border-line text-sm">
            <thead className="bg-paper text-left text-xs text-muted">
              <tr><th className="px-3 py-2 font-medium">Tên hàng</th><th className="px-3 py-2 font-medium">Mã / model</th><th className="px-3 py-2 text-right font-medium">Số lượng</th><th className="px-3 py-2 text-right font-medium">Đã xong</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {t.items.map((i: any) => (
                <tr key={i.productId}>
                  <td className={clsx('px-3 py-2', i.parentProductId ? 'pl-8 text-lead' : 'font-medium text-ink')}>{i.parentProductId && <span className="text-muted">+ </span>}{i.name}</td>
                  <td className="px-3 py-2 text-muted tabular">{i.model ?? (i.custom ? <span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber">Ngoài danh mục</span> : '')}</td>
                  <td className="px-3 py-2 text-right tabular">{i.quantity} <span className="text-muted">{i.unit}</span></td>
                  <td className={clsx('px-3 py-2 text-right tabular', (i.doneQuantity ?? 0) >= i.quantity ? 'font-medium text-jade' : 'text-muted')}>
                    {(i.doneQuantity ?? 0) >= i.quantity ? <span className="inline-flex items-center gap-1"><CheckCircle2 className="size-4" /> Xong</span> : `${i.doneQuantity ?? 0}/${i.quantity}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {t.objective && <Block title="Mục tiêu cần đạt">{t.objective}</Block>}
      {t.expectedOutput && <Block title="Yêu cầu đầu ra">{t.expectedOutput}</Block>}
      {t.acceptanceCriteria && <Block title="Tiêu chí đánh giá hoàn thành">{t.acceptanceCriteria}</Block>}
      {fields.length > 0 && (
        <Block title="Thông tin theo loại công việc">
          <dl className="grid gap-2 sm:grid-cols-2">
            {fields.map((f) => (
              <div key={f.id}><dt className="text-xs text-muted">{f.label}</dt><dd>{String(t.customFields?.[f.fieldKey] ?? '—')}</dd></div>
            ))}
          </dl>
        </Block>
      )}
      {t.internalNote !== undefined && t.internalNote && (
        <section className="py-3">
          <h3 className="mb-1 text-sm font-semibold text-amber">Ghi chú nội bộ</h3>
          <div className="whitespace-pre-wrap rounded-md bg-amber-50 px-3 py-2 text-sm">{t.internalNote}</div>
        </section>
      )}
      {t.children.length > 0 && (
        <section className="py-3">
          <h3 className="mb-2 text-sm font-semibold text-muted">Công việc con ({t.children.length})</h3>
          <ul className="divide-y divide-line rounded-md border border-line">
            {t.children.map((c: any) => (
              <li key={c.id}>
                <Link to={`/tasks/${c.id}`} className="flex flex-wrap items-center gap-3 px-3 py-2.5 hover:bg-ink-50/50">
                  <span className="flex-1 min-w-40"><span className="block text-sm font-medium text-ink">{c.title}</span><span className="text-xs text-muted tabular">{c.code} · {c.participants[0]?.user.fullName}</span></span>
                  <span className="w-32"><Progress value={c.progressPercent} /></span>
                  <StatusBadge status={c.status} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

// ---------------- Tiến độ ----------------
function useUploader(taskId: string) {
  const qc = useQueryClient();
  return async (file: File, category: Cat, extra: Record<string, string> = {}) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('category', category);
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
    const r = await api.upload(`/tasks/${taskId}/documents`, fd);
    qc.invalidateQueries({ queryKey: ['documents', taskId] });
    return r as { versionId: string; documentId: string };
  };
}

function ProgressTab({ t }: { t: any }) {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: ['progress', t.id], queryFn: () => api.get(`/tasks/${t.id}/progress`) });
  const upload = useUploader(t.id);
  const [form, setForm] = useState({ percent: t.progressPercent, content: '', difficulties: '', supportRequest: '', result: '' });
  const items: any[] = t.items ?? [];
  const [done, setDone] = useState<Record<string, number>>(() => Object.fromEntries(items.map((i) => [i.productId, i.doneQuantity ?? 0])));
  useEffect(() => setDone(Object.fromEntries((t.items ?? []).map((i: any) => [i.productId, i.doneQuantity ?? 0]))), [t.items]);
  const totalQty = items.reduce((s, i) => s + i.quantity, 0);
  const itemPercent = totalQty ? Math.round((items.reduce((s, i) => s + Math.min(done[i.productId] ?? 0, i.quantity), 0) / totalQty) * 100) : null;
  const changedItems = items.filter((i) => (done[i.productId] ?? 0) !== (i.doneQuantity ?? 0));
  const setDoneQty = (id: string, q: number, max: number) => setDone({ ...done, [id]: Math.max(0, Math.min(max, Math.floor(q) || 0)) });
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const ids: string[] = [];
      for (const f of files) ids.push((await upload(f, 'EXECUTION')).versionId);
      const summary = changedItems.map((i) => `${i.name}: ${done[i.productId] ?? 0}/${i.quantity} ${i.unit}`).join('; ');
      const content = form.content.trim() || (summary ? `Cập nhật hàng hóa đã xong: ${summary}` : '');
      if (content.length < 3) throw new Error('Vui lòng nhập nội dung báo cáo tiến độ');
      await api.post(`/tasks/${t.id}/progress`, {
        ...form,
        content,
        percent: itemPercent ?? form.percent,
        itemsDone: items.length ? items.map((i) => ({ productId: i.productId, doneQuantity: done[i.productId] ?? 0 })) : undefined,
        difficulties: form.difficulties || undefined, supportRequest: form.supportRequest || undefined, result: form.result || undefined, attachmentVersionIds: ids });
      setForm({ ...form, content: '', difficulties: '', supportRequest: '', result: '' });
      setFiles([]);
      qc.invalidateQueries({ queryKey: ['task', t.id] });
      qc.invalidateQueries({ queryKey: ['progress', t.id] });
      toast('Đã cập nhật tiến độ');
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-5">
      {t.can.updateProgress && (
        <form onSubmit={submit} className="space-y-3 rounded-lg border border-line bg-ink-50/30 p-4">
          {items.length > 0 ? (
            <div>
              <div className="mb-1.5 flex items-center justify-between text-sm"><span className="label mb-0">Hàng hóa đã hoàn thành</span><span className="font-semibold tabular text-ink">{itemPercent}%</span></div>
              <div className="divide-y divide-line rounded-md border border-line bg-white">
                {items.map((i) => {
                  const d = done[i.productId] ?? 0;
                  const full = d >= i.quantity;
                  return (
                    <div key={i.productId} className={clsx('flex flex-wrap items-center gap-3 px-3 py-2', i.parentProductId && 'pl-8')}>
                      <label className="flex min-w-40 flex-1 items-center gap-2 text-sm cursor-pointer">
                        <input type="checkbox" className="size-4 accent-jade" checked={full} onChange={(e) => setDoneQty(i.productId, e.target.checked ? i.quantity : 0, i.quantity)} aria-label={`${i.name} hoàn thành`} />
                        <span className={clsx(i.parentProductId ? '' : 'font-medium text-ink', full && 'text-jade')}>{i.name}</span>
                        {i.model && <span className="text-muted tabular">{i.model}</span>}
                      </label>
                      <span className="flex items-center gap-1.5 text-sm">
                        <span className="text-muted">Đã xong</span>
                        <input type="number" min={0} max={i.quantity} className="input min-h-9 w-20 text-right tabular" value={d} onChange={(e) => setDoneQty(i.productId, Number(e.target.value), i.quantity)} aria-label={`Số lượng ${i.name} đã xong`} />
                        <span className="w-16 text-muted tabular">/ {i.quantity} {i.unit}</span>
                      </span>
                    </div>
                  );
                })}
              </div>
              <p className="mt-1 text-xs text-muted">Phần trăm tiến độ tính theo tổng số lượng đã xong.</p>
            </div>
          ) : (
            <Field label={`Phần trăm hoàn thành: ${form.percent}%`}>
              <input type="range" min={0} max={100} step={5} value={form.percent} onChange={(e) => setForm({ ...form, percent: Number(e.target.value) })} className="w-full accent-ink" aria-label="Phần trăm hoàn thành" />
            </Field>
          )}
          <Field label="Báo cáo tiến độ" required={!items.length} hint={items.length ? 'Bỏ trống thì hệ thống tự ghi các mục đã cập nhật' : undefined}><textarea className="textarea" value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} required={!items.length} minLength={3} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Khó khăn, vướng mắc"><textarea className="textarea min-h-20" value={form.difficulties} onChange={(e) => setForm({ ...form, difficulties: e.target.value })} /></Field>
            <Field label="Đề xuất hỗ trợ"><textarea className="textarea min-h-20" value={form.supportRequest} onChange={(e) => setForm({ ...form, supportRequest: e.target.value })} /></Field>
          </div>
          <Field label="Kết quả thực hiện"><textarea className="textarea min-h-20" value={form.result} onChange={(e) => setForm({ ...form, result: e.target.value })} /></Field>
          <Field label="Đính kèm hình ảnh, tài liệu">
            <input type="file" multiple className="block text-sm" onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
          </Field>
          <ErrorBox error={err} />
          <button className="btn-primary" disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" />} Gửi cập nhật</button>
        </form>
      )}
      {list.isLoading ? <Spinner /> : !list.data?.length ? <Empty title="Chưa có cập nhật tiến độ" /> : (
        <ol className="relative space-y-5 border-l-2 border-line pl-5">
          {list.data.map((p: any) => (
            <li key={p.id} className="relative">
              <span className="absolute -left-[27px] top-1 flex size-3 rounded-full border-2 border-white bg-ink" aria-hidden />
              <div className="flex flex-wrap items-baseline gap-x-2 text-sm"><b className="font-medium">{p.userName}</b><span className="text-muted">{fDateTime(p.createdAt)}</span><span className="ml-auto rounded bg-ink-50 px-2 text-sm font-semibold tabular text-ink">{p.percent}%</span></div>
              <p className="mt-1 whitespace-pre-wrap">{p.content}</p>
              {p.difficulties && <p className="mt-1 text-sm"><span className="font-medium text-amber">Khó khăn: </span>{p.difficulties}</p>}
              {p.supportRequest && <p className="mt-1 text-sm"><span className="font-medium text-sky">Đề xuất hỗ trợ: </span>{p.supportRequest}</p>}
              {p.result && <p className="mt-1 text-sm"><span className="font-medium text-jade">Kết quả: </span>{p.result}</p>}
              {p.attachments.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{p.attachments.map((a: any) => <FileChip key={a.id} v={a} />)}</div>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function FileChip({ v }: { v: { id: string; originalName: string; sizeBytes?: number } }) {
  return (
    <button onClick={() => downloadFile(`/documents/versions/${v.id}/download`, v.originalName)} className="inline-flex items-center gap-1.5 rounded-md border border-line bg-white px-2.5 py-1 text-sm hover:bg-ink-50 cursor-pointer">
      <FileText className="size-4 text-muted" /> {v.originalName} {v.sizeBytes ? <span className="text-xs text-muted">{fSize(v.sizeBytes)}</span> : null}
    </button>
  );
}

// ---------------- Trao đổi ----------------
function CommentsTab({ t }: { t: any }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['comments', t.id], queryFn: () => api.get(`/tasks/${t.id}/comments`), refetchInterval: 30000 });
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<any>(null);
  const [editing, setEditing] = useState<{ id: string; content: string } | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const me = (qc.getQueryData(['me']) as any)?.id;
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    try {
      await api.post(`/tasks/${t.id}/comments`, { content: text.trim(), parentId: replyTo?.id });
      setText('');
      setReplyTo(null);
      list.refetch();
    } catch (e) {
      setErr(e);
    }
  };
  // Góp ý theo từng tài liệu nằm ở thẻ Tài liệu
  const roots = (list.data ?? []).filter((c: any) => !c.parentId && !c.documentId);
  const replies = (pid: string) => (list.data ?? []).filter((c: any) => c.parentId === pid);
  const renderItem = (c: any) => (
    <div className="flex gap-3">
      <Avatar name={c.userName ?? '?'} userId={c.userId} />
      <div className="min-w-0 flex-1">
        <div className="text-sm"><b className="font-medium">{c.userName}</b> <span className="text-muted">{fRelative(c.createdAt)}{c.editedAt && ' · đã sửa'}</span></div>
        {editing?.id === c.id ? (
          <div className="mt-1 space-y-2">
            <textarea className="textarea min-h-16" value={editing!.content} onChange={(e) => setEditing({ id: c.id, content: e.target.value })} />
            <div className="flex gap-2">
              <button className="btn-primary min-h-8 text-xs" onClick={async () => { await api.put(`/tasks/${t.id}/comments/${c.id}`, { content: editing!.content }); setEditing(null); list.refetch(); }}>Lưu</button>
              <button className="btn-ghost min-h-8 text-xs" onClick={() => setEditing(null)}>Hủy</button>
            </div>
          </div>
        ) : c.deletedAt ? (
          <p className="mt-0.5 text-sm italic text-muted">Bình luận đã bị xóa</p>
        ) : (
          <p className="mt-0.5 whitespace-pre-wrap break-words">{c.content}</p>
        )}
        {!c.deletedAt && !editing && (
          <div className="mt-1 flex gap-3 text-xs text-muted">
            {!c.parentId && <button className="hover:text-ink cursor-pointer" onClick={() => setReplyTo(c)}>Trả lời</button>}
            <CommentOwnerActions c={c} onEdit={() => setEditing({ id: c.id, content: c.content })} onDelete={async () => { await api.del(`/tasks/${t.id}/comments/${c.id}`); list.refetch(); }} me={me} />
          </div>
        )}
      </div>
    </div>
  );
  return (
    <div className="space-y-5">
      {list.isLoading ? <Spinner /> : !roots.length ? <Empty title="Chưa có trao đổi" hint="Đặt câu hỏi hoặc ghi chú cho mọi người tham gia công việc." /> : (
        <ul className="space-y-5">
          {roots.map((c: any) => (
            <li key={c.id} className="space-y-3">
              {renderItem(c)}
              {replies(c.id).length > 0 && <div className="ml-11 space-y-3 border-l-2 border-line pl-4">{replies(c.id).map((r: any) => <div key={r.id}>{renderItem(r)}</div>)}</div>}
            </li>
          ))}
        </ul>
      )}
      {t.can.comment && (
        <form onSubmit={send} className="space-y-2 border-t border-line pt-4">
          {replyTo && <div className="flex items-center gap-2 text-sm text-muted">Trả lời {replyTo.userName} <button type="button" onClick={() => setReplyTo(null)} aria-label="Bỏ trả lời"><X className="size-4" /></button></div>}
          <textarea className="textarea min-h-20" placeholder="Viết bình luận…" value={text} onChange={(e) => setText(e.target.value)} maxLength={5000} aria-label="Nội dung bình luận" />
          <ErrorBox error={err} />
          <button className="btn-primary" disabled={!text.trim()}><Send className="size-4" /> Gửi</button>
        </form>
      )}
    </div>
  );
}
function CommentOwnerActions({ c, onEdit, onDelete, noEdit }: { c: any; onEdit: () => void; onDelete: () => void; me?: string; noEdit?: boolean }) {
  const meQ = useQuery({ queryKey: ['auth-me-lite'], queryFn: () => api.get('/auth/me'), staleTime: Infinity });
  if (meQ.data?.id !== c.userId) return null;
  return (
    <>
      {!noEdit && <button className="hover:text-ink cursor-pointer" onClick={onEdit}>Sửa</button>}
      <button className="hover:text-seal cursor-pointer" onClick={onDelete}>Xóa</button>
    </>
  );
}

// ---------------- Tài liệu ----------------
function DocumentsTab({ t }: { t: any }) {
  const qc = useQueryClient();
  const toast = useToast();
  const docs = useQuery({ queryKey: ['documents', t.id], queryFn: () => api.get(`/tasks/${t.id}/documents`) });
  const comments = useQuery({ queryKey: ['comments', t.id], queryFn: () => api.get(`/tasks/${t.id}/comments`), refetchInterval: 30000 });
  const settings = useQuery({ queryKey: ['file-settings'], queryFn: () => api.get('/settings/files'), staleTime: 300000 });
  const upload = useUploader(t.id);
  const { openPreview, previewModal } = useDocPreview();
  const [busy, setBusy] = useState<string | null>(null);
  const canUpload: Record<Cat, boolean> = { ASSIGNMENT: t.can.uploadAssignment, EXECUTION: t.can.uploadExecution, ACCEPTANCE: t.can.uploadAcceptance };
  const reqs = (t.taskType.requiredDocuments as any[]) ?? [];
  const doUpload = async (cat: Cat, files: FileList | null, extra: Record<string, string> = {}) => {
    if (!files?.length) return;
    setBusy(cat + (extra.documentId ?? (extra.parentId ? extra.parentId + ':sup' : '')));
    try {
      for (const f of Array.from(files)) await upload(f, cat, extra);
      toast(extra.draftInvoice ? 'Đã tải lên hóa đơn nháp' : 'Đã tải lên');
      if (extra.draftInvoice) {
        qc.invalidateQueries({ queryKey: ['tasks'] });
        qc.invalidateQueries({ queryKey: ['invoice-count'] });
      }
      qc.invalidateQueries({ queryKey: ['task', t.id] });
    } catch (e: any) {
      toast(e.message, 'err');
    } finally {
      setBusy(null);
    }
  };
  const onDocDeleted = () => {
    docs.refetch();
    // xóa hóa đơn nháp làm đơn quay về Chờ xuất nháp
    qc.invalidateQueries({ queryKey: ['task', t.id] });
    qc.invalidateQueries({ queryKey: ['tasks'] });
    qc.invalidateQueries({ queryKey: ['invoice-count'] });
  };
  if (docs.isLoading) return <Spinner />;
  return (
    <div className="space-y-6">
      {settings.data && <p className="text-xs text-muted">Định dạng cho phép: {settings.data.allowedExtensions.join(', ')} · tối đa {settings.data.maxSizeMb} MB mỗi tệp</p>}
      {(Object.keys(CAT) as Cat[]).map((cat) => {
        const all = (docs.data ?? []).filter((d: any) => d.category === cat);
        const ids = new Set(all.map((d: any) => d.id));
        // Hồ sơ bổ sung hiển thị dưới tài liệu gốc; nếu tài liệu gốc đã bị xóa thì hiển thị như tài liệu thường
        const list = all.filter((d: any) => !d.parentId || !ids.has(d.parentId));
        const catReqs = reqs.filter((r) => r.category === cat);
        return (
          <section key={cat}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold text-ink">{CAT[cat]} <span className="text-sm font-normal text-muted">({list.length})</span></h3>
              {canUpload[cat] && (
                <div className="flex flex-wrap items-center gap-3">
                  <label className="btn-secondary min-h-9 cursor-pointer">
                    {busy === cat ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} Tải lên
                    <input
                      type="file"
                      multiple
                      className="sr-only"
                      onChange={(e) => { doUpload(cat, e.target.files); e.target.value = ''; }}
                    />
                  </label>
                </div>
              )}
            </div>
            {catReqs.length > 0 && (
              <ul className="mb-2 space-y-1">
                {catReqs.map((r) => {
                  const done = list.some((d: any) => d.requirementId === r.id);
                  return (
                    <li key={r.id} className={clsx('flex flex-wrap items-center gap-2 rounded-md px-3 py-1.5 text-sm', done ? 'bg-jade-50 text-jade' : 'bg-amber-50 text-amber')}>
                      {done ? <CheckCircle2 className="size-4" /> : <FileText className="size-4" />} {r.name} {r.isRequired && !done && '(bắt buộc)'}
                      {!done && canUpload[cat] && (
                        <label className="ml-auto cursor-pointer font-medium underline">
                          Tải lên
                          <input type="file" className="sr-only" onChange={(e) => { doUpload(cat, e.target.files, { requirementId: r.id, title: r.name }); e.target.value = ''; }} />
                        </label>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {!list.length ? <p className="rounded-md border border-dashed border-line px-3 py-4 text-center text-sm text-muted">Chưa có tài liệu</p> : (
              <ul className="divide-y divide-line rounded-md border border-line">
                {list.map((d: any) => (
                  <DocRow
                    key={d.id}
                    d={d}
                    t={t}
                    canUpload={canUpload[cat]}
                    onPreview={openPreview}
                    onNewVersion={(f) => doUpload(cat, f, { documentId: d.id })}
                    busy={busy === cat + d.id}
                    onDeleted={onDocDeleted}
                    supplements={all.filter((x: any) => x.parentId === d.id)}
                    comments={(comments.data ?? []).filter((c: any) => c.documentId === d.id)}
                    onComment={() => comments.refetch()}
                    onSupplement={(f) => doUpload(cat, f, { parentId: d.id })}
                    supplementBusy={busy === cat + d.id + ':sup'}
                    renderChild={(x: any) => <DocRow key={x.id} d={x} t={t} canUpload={canUpload[cat] || t.can.supplement} onPreview={openPreview} onNewVersion={(f) => doUpload(cat, f, { documentId: x.id })} busy={busy === cat + x.id} onDeleted={onDocDeleted} child />}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })}
      {previewModal}
    </div>
  );
}

interface DocRowProps {
  d: any;
  t: any;
  canUpload: boolean;
  onPreview: (v: any) => void;
  onNewVersion: (f: FileList | null) => void;
  busy: boolean;
  onDeleted: () => void;
  /** Dòng hồ sơ bổ sung nằm dưới tài liệu gốc */
  child?: boolean;
  supplements?: any[];
  comments?: any[];
  onComment?: () => void;
  onSupplement?: (f: FileList | null) => void;
  supplementBusy?: boolean;
  renderChild?: (d: any) => ReactNode;
}

function DocRow({ d, t, canUpload, onPreview, onNewVersion, busy, onDeleted, child, supplements = [], comments = [], onComment, onSupplement, supplementBusy, renderChild }: DocRowProps) {
  const [showAll, setShowAll] = useState(false);
  const [writing, setWriting] = useState(false);
  const { me } = useAuth();
  const toast = useToast();
  const cur = d.versions[0];
  const vs = showAll ? d.versions : [cur];
  const Tag = child ? 'div' : 'li';
  return (
    <Tag className={child ? 'py-2' : 'px-3 py-2.5'}>
      <div className="flex flex-wrap items-center gap-2">
        {child ? <CornerDownRight className="size-4 text-muted" aria-hidden /> : <FileText className="size-5 text-muted" aria-hidden />}
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium">{d.title}</span>
            {d.isDraftInvoice && <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber ring-1 ring-inset ring-amber/40">Hóa đơn nháp</span>}
          </span>
          <span className="text-xs text-muted">Phiên bản {cur.versionNo} · {cur.uploadedByName} · {fDateTime(cur.uploadedAt)} · {fSize(cur.sizeBytes)}{cur.locked && ' · đã nộp nghiệm thu'}</span>
        </span>
        <div className="flex gap-1">
          {cur.previewable && <button className="btn-ghost min-h-9 px-2" onClick={() => onPreview(cur)} aria-label="Xem trước"><Eye className="size-4" /></button>}
          <button className="btn-ghost min-h-9 px-2" onClick={() => downloadFile(`/documents/versions/${cur.id}/download`, cur.originalName)} aria-label="Tải xuống"><Download className="size-4" /></button>
          {canUpload && (
            <label className="btn-ghost min-h-9 px-2 cursor-pointer" title="Tải phiên bản mới">
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}<span className="sr-only">Tải phiên bản mới</span>
              <input type="file" className="sr-only" onChange={(e) => { onNewVersion(e.target.files); e.target.value = ''; }} />
            </label>
          )}
          {!d.versions.some((v: any) => v.locked) && (t.can.edit || canUpload || d.createdBy === me?.id) && (
            <button className="btn-ghost min-h-9 px-2 hover:text-seal" aria-label="Xóa tài liệu" onClick={async () => { try { await api.del(`/documents/${d.id}`); onDeleted(); } catch (e: any) { toast(e.message, 'err'); } }}><Trash2 className="size-4" /></button>
          )}
        </div>
      </div>
      {d.versions.length > 1 && (
        <div className="ml-7 mt-1">
          <button className="text-xs text-sky hover:underline cursor-pointer" onClick={() => setShowAll((x) => !x)}>{showAll ? 'Ẩn các phiên bản cũ' : `Xem ${d.versions.length - 1} phiên bản cũ`}</button>
          {showAll && (
            <ul className="mt-1 space-y-1">
              {vs.slice(1).map((v: any) => (
                <li key={v.id} className="flex items-center gap-2 text-xs text-muted">
                  v{v.versionNo} · {v.originalName} · {v.uploadedByName} · {fDateTime(v.uploadedAt)}
                  <button className="text-sky hover:underline cursor-pointer" onClick={() => downloadFile(`/documents/versions/${v.id}/download`, v.originalName)}>Tải</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {!child && (
        <>
          {comments.length > 0 && <DocComments t={t} d={d} comments={comments} onChange={() => onComment?.()} />}
          {supplements.length > 0 && (
            <div className="ml-7 mt-1.5 border-l-2 border-line pl-3" aria-label={`Hồ sơ bổ sung cho ${d.title}`}>
              <div className="text-xs font-medium text-muted">Hồ sơ bổ sung ({supplements.length})</div>
              {supplements.map((x) => renderChild?.(x))}
            </div>
          )}
          <div className="ml-7 mt-1.5 flex flex-wrap gap-1">
            {t.can.comment && !writing && (
              <button className="btn-ghost min-h-8 px-2 text-xs" onClick={() => setWriting(true)}><MessageSquare className="size-3.5" /> Góp ý</button>
            )}
            {(canUpload || t.can.supplement) && (
              <label className="btn-ghost min-h-8 cursor-pointer px-2 text-xs">
                {supplementBusy ? <Loader2 className="size-3.5 animate-spin" /> : <FilePlus2 className="size-3.5" />} Bổ sung hồ sơ
                <input type="file" multiple className="sr-only" onChange={(e) => { onSupplement?.(e.target.files); e.target.value = ''; }} />
              </label>
            )}
          </div>
          {writing && <DocCommentForm t={t} d={d} onDone={() => { setWriting(false); onComment?.(); }} onCancel={() => setWriting(false)} />}
        </>
      )}
    </Tag>
  );
}

/** Góp ý cho một tài liệu: hiển thị gọn ngay dưới tài liệu, có trả lời một cấp */
function DocComments({ t, d, comments, onChange }: { t: any; d: any; comments: any[]; onChange: () => void }) {
  const [replyTo, setReplyTo] = useState<any>(null);
  const toast = useToast();
  const roots = comments.filter((c) => !c.parentId);
  const item = (c: any) => (
    <div className="flex gap-2">
      <Avatar name={c.userName ?? '?'} userId={c.userId} size="sm" />
      <div className="min-w-0 flex-1 text-sm">
        <span className="font-medium">{c.userName}</span> <span className="text-xs text-muted" title={fDateTime(c.createdAt)}>{fRelative(c.createdAt)}{c.editedAt && ' · đã sửa'}</span>
        {c.deletedAt ? <p className="italic text-muted">Góp ý đã bị xóa</p> : <p className="whitespace-pre-wrap break-words">{c.content}</p>}
        {!c.deletedAt && (
          <div className="flex gap-3 text-xs text-muted">
            {!c.parentId && t.can.comment && <button className="hover:text-ink cursor-pointer" onClick={() => setReplyTo(c)}>Trả lời</button>}
            <CommentOwnerActions c={c} onEdit={() => undefined} onDelete={async () => { await api.del(`/tasks/${t.id}/comments/${c.id}`).catch((e) => toast(e.message, 'err')); onChange(); }} noEdit />
          </div>
        )}
      </div>
    </div>
  );
  return (
    <div className="ml-7 mt-2 space-y-2 rounded-md bg-amber-50/60 px-3 py-2 ring-1 ring-amber/15" aria-label={`Góp ý cho ${d.title}`}>
      {roots.map((c) => (
        <div key={c.id} className="space-y-2">
          {item(c)}
          {comments.filter((r) => r.parentId === c.id).map((r) => <div key={r.id} className="ml-8">{item(r)}</div>)}
          {replyTo?.id === c.id && <div className="ml-8"><DocCommentForm t={t} d={d} parentId={c.id} onDone={() => { setReplyTo(null); onChange(); }} onCancel={() => setReplyTo(null)} /></div>}
        </div>
      ))}
    </div>
  );
}

function DocCommentForm({ t, d, parentId, onDone, onCancel }: { t: any; d: any; parentId?: string; onDone: () => void; onCancel: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/tasks/${t.id}/comments`, parentId ? { content: text.trim(), parentId } : { content: text.trim(), documentId: d.id });
      onDone();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={send} className={clsx('space-y-2', !parentId && 'ml-7 mt-2')}>
      <textarea
        className="textarea min-h-16"
        autoFocus
        placeholder={parentId ? 'Viết trả lời…' : 'Ví dụ: Thiếu hợp đồng, nhờ bổ sung'}
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={5000}
        aria-label={parentId ? 'Nội dung trả lời' : `Góp ý cho ${d.title}`}
      />
      <ErrorBox error={err} />
      <div className="flex gap-2">
        <button className="btn-primary min-h-8 text-xs" disabled={busy || !text.trim()}><Send className="size-3.5" /> Gửi góp ý</button>
        <button type="button" className="btn-ghost min-h-8 text-xs" onClick={onCancel}>Hủy</button>
      </div>
    </form>
  );
}

// ---------------- Phê duyệt ----------------
function ApprovalTab({ t }: { t: any }) {
  return (
    <div className="space-y-6">
      <section>
        <h3 className="mb-2 font-semibold text-ink">Quy trình phê duyệt</h3>
        <ol className="flex flex-wrap items-center gap-2">
          {t.approvalSteps.map((s: any, i: number) => {
            const active = t.status === 'PENDING_APPROVAL' && t.currentApprovalStep === s.order;
            const passed = t.status === 'COMPLETED' || (t.status === 'PENDING_APPROVAL' && t.currentApprovalStep > s.order);
            return (
              <li key={s.order} className="flex items-center gap-2">
                <span className={clsx('rounded-md border px-3 py-2 text-sm', active ? 'border-amber bg-amber-50' : passed ? 'border-jade bg-jade-50' : 'border-line')}>
                  <span className="block text-xs text-muted">Bước {s.order}: {s.name}</span>
                  <span className="font-medium">{s.approverName}</span>
                </span>
                {i < t.approvalSteps.length - 1 && <span className="text-muted" aria-hidden>→</span>}
              </li>
            );
          })}
        </ol>
      </section>
      <section>
        <h3 className="mb-2 font-semibold text-ink">Các lần gửi kết quả</h3>
        {!t.submissions.length ? <Empty title="Chưa gửi kết quả lần nào" /> : (
          <ul className="space-y-3">
            {t.submissions.map((s: any) => (
              <li key={s.id} className="rounded-lg border border-line p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <b className="font-medium">Lần {s.submissionNo}</b>
                  <span className={clsx('rounded-full px-2 py-0.5 text-xs font-medium', { PENDING: 'bg-amber-50 text-amber', APPROVED: 'bg-jade-50 text-jade', REJECTED: 'bg-seal-50 text-seal', WITHDRAWN: 'bg-ink-50 text-muted' }[s.status as string])}>
                    {{ PENDING: 'Đang chờ duyệt', APPROVED: 'Đã phê duyệt', REJECTED: 'Bị từ chối', WITHDRAWN: 'Đã rút lại' }[s.status as string]}
                  </span>
                  <span className="text-sm text-muted">{s.submittedByName} · {fDateTime(s.submittedAt)}</span>
                </div>
                <p className="mt-2 whitespace-pre-wrap">{s.summary}</p>
                {s.attachments.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{s.attachments.map((a: any) => <FileChip key={a.id} v={a} />)}</div>}
                {s.decisions.length > 0 && (
                  <ul className="mt-3 space-y-2 border-t border-line pt-3">
                    {s.decisions.map((d: any) => (
                      <li key={d.id} className="text-sm">
                        <span className={d.decision === 'APPROVED' ? 'font-medium text-jade' : 'font-medium text-seal'}>{d.decision === 'APPROVED' ? 'Phê duyệt' : 'Từ chối'}</span> bước {d.stepOrder} bởi {d.approverName}
                        {d.onBehalf && ' (phê duyệt thay)'} · <span className="text-muted">{fDateTime(d.decidedAt)}</span>
                        {d.reason && <p className={clsx('mt-1 rounded-md px-3 py-2', d.decision === 'REJECTED' ? 'bg-seal-50' : 'bg-ink-50')}>{d.decision === 'REJECTED' ? 'Lý do: ' : ''}{d.reason}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// ---------------- Lịch sử ----------------
function HistoryTab({ t }: { t: any }) {
  const q = useQuery({ queryKey: ['history', t.id], queryFn: () => api.get(`/tasks/${t.id}/history`) });
  if (q.isLoading) return <Spinner />;
  const describe = (h: any) => {
    if (h.action === 'task.status') return `${STATUS[h.before?.status as TaskStatus]?.label ?? h.before?.status} → ${STATUS[h.after?.status as TaskStatus]?.label ?? h.after?.status}${h.after?.reason ? ` · ${h.after.reason}` : ''}`;
    if (h.action === 'task.progress') return `Tiến độ ${h.before?.percent ?? 0}% → ${h.after?.percent}%`;
    if (h.action === 'document.upload') return `${h.after?.name} (phiên bản ${h.after?.version})`;
    if (h.action === 'task.update') return `Thay đổi: ${Object.keys(h.after ?? {}).join(', ')}`;
    if (h.action === 'task.reject') return `Lý do: ${h.after?.reason}`;
    if (h.action === 'task.transfer') return `Lý do: ${h.after?.reason}`;
    if (h.action === 'order.handover') return h.after?.auto ? 'Tự động khi được duyệt hoàn thành' : '';
    if (h.action === 'order.invoiced') return h.after?.invoiceNo ? `Số hóa đơn ${h.after.invoiceNo}` : '';
    if (h.action === 'order.undo_invoice') return `Lý do: ${h.after?.reason}`;
    return '';
  };
  return (
    <ol className="space-y-3">
      {q.data?.map((h: any) => (
        <li key={h.id} className="flex gap-3 text-sm">
          <span className="w-32 shrink-0 tabular text-muted">{fDateTime(h.createdAt)}</span>
          <span><b className="font-medium">{h.actorName}</b> · {ACTION_LABEL[h.action] ?? h.action}{describe(h) && <span className="text-muted"> · {describe(h)}</span>}</span>
        </li>
      ))}
    </ol>
  );
}

// ---------------- Cột phải: hóa đơn ----------------
/** Xem trước tài liệu (ảnh, PDF, Word/Excel) trong hộp thoại; dùng ở tab Tài liệu và ô Hóa đơn */
export function useDocPreview() {
  const toast = useToast();
  const [preview, setPreview] = useState<{ id: string; url: string; name: string; mime: string; blob: Blob; office: OfficeKind | null } | null>(null);
  const openPreview = async (v: any) => {
    try {
      const blob = await api.blob(`/documents/versions/${v.id}/download?inline=1`);
      setPreview({ id: v.id, url: URL.createObjectURL(blob), name: v.originalName, mime: blob.type, blob, office: officeKind(v.originalName) });
    } catch (e: any) {
      toast(e.message, 'err');
    }
  };
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);
  const previewModal = (
  <Modal
    open={!!preview}
    onClose={() => setPreview(null)}
    title={preview?.name ?? ''}
    wide
    xl={!!preview?.office}
    footer={preview?.office ? <button className="btn-secondary" onClick={() => downloadFile(`/documents/versions/${preview.id}/download`, preview.name)}><Download className="size-4" /> Tải xuống</button> : undefined}
  >
    {preview && (preview.office ? <OfficePreview blob={preview.blob} kind={preview.office} /> : preview.mime.startsWith('image/') ? <img src={preview.url} alt={preview.name} className="mx-auto max-h-[70vh]" /> : <iframe src={preview.url} title={preview.name} className="h-[70vh] w-full rounded border border-line" />)}
  </Modal>
  );
  return { openPreview, previewModal };
}

/** Xác nhận xuất hóa đơn: bắt buộc số hóa đơn và file hóa đơn đã ký (dùng ở ô Hóa đơn và trang Hóa đơn) */
export function SignedInvoiceDialog({ task, open, onClose, onDone }: { task: { id: string; title: string } | null; open: boolean; onClose: () => void; onDone: (updated: any) => void }) {
  const upload = useUploader(task?.id ?? '');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  useEffect(() => {
    if (open) { setInvoiceNo(''); setInvoiceDate(new Date().toISOString().slice(0, 10)); setFile(null); setErr(null); }
  }, [open]);
  const submit = async () => {
    if (!task || !file) return;
    setBusy(true);
    setErr(null);
    try {
      const up = await upload(file, 'EXECUTION', { signedInvoice: 'true', title: `Hóa đơn đã ký số ${invoiceNo.trim()}` });
      const r = await api.post(`/tasks/${task.id}/order/invoiced`, { invoiceNo: invoiceNo.trim(), invoicedAt: invoiceDate ? new Date(`${invoiceDate}T12:00:00`).toISOString() : undefined, signedDocumentId: up.documentId });
      onDone(r);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Xác nhận đã xuất hóa đơn"
      footer={<><button className="btn-secondary" onClick={onClose}>Hủy</button><button className="btn-success" disabled={busy || !invoiceNo.trim() || !file} onClick={submit}>{busy && <Loader2 className="size-4 animate-spin" />} Xác nhận</button></>}
    >
      <div className="space-y-3">
        <ErrorBox error={err} />
        {task && <div className="text-sm font-medium text-ink">{task.title}</div>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Số hóa đơn"><input className="input tabular" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} maxLength={50} autoFocus /></Field>
          <Field label="Ngày xuất hóa đơn"><input type="date" className="input" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} /></Field>
        </div>
        <Field label="Hóa đơn đã ký (bắt buộc)">
          <label className={clsx('flex cursor-pointer items-center gap-2 rounded-md border border-dashed px-3 py-3 text-sm', file ? 'border-jade bg-jade-50 text-lead' : 'border-line text-muted hover:border-ink-100')}>
            <Upload className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{file ? file.name : 'Chọn file hóa đơn đã ký (PDF, ảnh...)'}</span>
            <input type="file" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
        </Field>
      </div>
    </Modal>
  );
}

function InvoiceCard({ t }: { t: any }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { openPreview, previewModal } = useDocPreview();
  const upload = useUploader(t.id);
  const docs = useQuery({ queryKey: ['documents', t.id], queryFn: () => api.get(`/tasks/${t.id}/documents`), enabled: !!t.hasDraftInvoice || !!t.invoiceDocumentId });
  const [dlg, setDlg] = useState<null | 'handover' | 'invoice' | 'undo' | 'none' | 'reject' | 'wrong'>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const can = t.can;
  const step = invoiceStep(t);
  const drafts = ((docs.data ?? []) as any[]).filter((d) => d.isDraftInvoice);
  // Hóa đơn đã ký: bản hiện tại lên đầu, bản cũ (đã hoàn tác / báo sai) giữ lại để đối chiếu
  const signedDocs = ((docs.data ?? []) as any[]).filter((d) => d.isSignedInvoice).sort((a, b) => (a.id === t.invoiceDocumentId ? -1 : b.id === t.invoiceDocumentId ? 1 : 0));
  const order = ['NO_DRAFT', 'PENDING', 'READY', 'DONE'] as const;
  const rank = step === 'NOT_NEEDED' ? 4 : step === 'REJECTED' ? 1 : step ? order.indexOf(step as (typeof order)[number]) : -1;
  const steps = [
    { label: 'Chờ hóa đơn nháp', meta: t.productionDoneAt && rank >= 0 ? `Chuyển ${fDateTime(t.productionDoneAt)}${t.productionDoneByName ? ` · ${t.productionDoneByName}` : ''}` : null },
    { label: step === 'REJECTED' ? 'Cần sửa nháp' : 'Chờ duyệt nháp', meta: null as string | null },
    { label: 'Sẵn sàng ký', meta: t.draftApprovedAt ? `Duyệt ${fDateTime(t.draftApprovedAt)} · ${t.draftApprovedByName ?? ''}` : null },
    {
      label: step === 'NOT_NEEDED' ? 'Không cần hóa đơn' : 'Đã xuất hóa đơn',
      meta: t.invoicedAt ? `${fDate(t.invoicedAt)}${t.invoiceNo ? ` · Số ${t.invoiceNo}` : ''}${t.invoicedByName ? ` · ${t.invoicedByName}` : ''}` : null,
    },
  ];
  const refresh = (r?: any) => {
    if (r) qc.setQueryData(['task', t.id], r);
    else qc.invalidateQueries({ queryKey: ['task', t.id] });
    for (const k of ['tasks', 'customers', 'invoice-count', 'documents']) qc.invalidateQueries({ queryKey: [k] });
    qc.invalidateQueries({ queryKey: ['history', t.id] });
  };
  const run = async (path: string, body: object, msg: string) => {
    setBusy(path);
    setErr(null);
    try {
      refresh(await api.post(`/tasks/${t.id}/order/${path}`, body));
      toast(msg);
      setDlg(null);
    } catch (e: any) {
      if (dlg) setErr(e);
      else toast(e.message, 'err');
    } finally {
      setBusy(null);
    }
  };
  const uploadDraft = async (files: FileList | null, documentId?: string) => {
    if (!files?.length) return;
    setBusy('upload');
    try {
      await upload(files[0], 'EXECUTION', documentId ? { documentId } : { draftInvoice: 'true', title: files[0].name });
      toast(documentId ? 'Đã tải bản nháp mới, đang chờ duyệt lại' : 'Đã tải lên hóa đơn nháp, đang chờ duyệt');
      refresh();
    } catch (e: any) {
      toast(e.message, 'err');
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="card p-4" aria-label="Hóa đơn">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className="font-semibold text-ink">Hóa đơn</h2>
        <CustomerTag c={t.customer} />
      </div>
      <div className="mb-3 text-sm">
        <div className="text-lead">{t.customer?.name}</div>
        <div className="text-xs text-muted">{[t.customer?.representative && `Đại diện: ${t.customer.representative}`, t.customer?.taxCode && `MST ${t.customer.taxCode}`].filter(Boolean).join(' · ')}</div>
      </div>
      {!t.orderStage ? (
        <p className="rounded-md bg-ink-50 px-3 py-2 text-sm text-muted">Việc này chưa cần xuất hóa đơn. Khi cần, bấm Đề nghị xuất hóa đơn để chuyển phòng kế toán.</p>
      ) : rank < 0 ? (
        <p className="rounded-md bg-ink-50 px-3 py-2 text-sm text-muted">Việc đang làm. Duyệt hoàn thành xong sẽ tự chuyển sang kế toán làm hóa đơn.</p>
      ) : (
        <ol className="relative space-y-3 border-l border-line pl-4">
          {steps.map((s, i) => {
            const done = i < rank || (i === 3 && rank >= 3);
            const current = i === rank && rank < 3;
            if (i === 1 && rank === 4 && !t.hasDraftInvoice) return null;
            return (
              <li key={s.label} className="relative">
                <span className={clsx('absolute -left-[21px] top-1 size-2.5 rounded-full ring-2 ring-white', done ? 'bg-jade' : current ? (step === 'REJECTED' ? 'bg-seal' : 'bg-amber') : 'bg-line')} aria-hidden />
                <div className={clsx('text-sm', done ? 'text-lead' : current ? (step === 'REJECTED' ? 'font-semibold text-seal' : 'font-semibold text-ink') : 'text-muted')}>
                  {s.label}{current && <span className="sr-only"> (hiện tại)</span>}
                </div>
                {s.meta && <div className="text-xs text-muted tabular">{s.meta}</div>}
              </li>
            );
          })}
        </ol>
      )}
      {signedDocs.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {signedDocs.map((d) => {
            const v = d.versions[0];
            const cur = d.id === t.invoiceDocumentId;
            return (
              <li key={d.id} className={clsx('flex items-center gap-2 rounded-md border px-2.5 py-2 text-sm', cur ? 'border-jade/40 bg-jade-50' : 'border-line bg-paper opacity-75')}>
                <FileText className={clsx('size-4 shrink-0', cur ? 'text-jade' : 'text-muted')} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{cur ? 'Hóa đơn đã ký' : 'Hóa đơn đã ký (bản cũ, đã thay)'}</span>
                  <span className="block truncate text-xs text-muted">{v.originalName} · {v.uploadedByName} · {fDateTime(v.uploadedAt)}</span>
                </span>
                {v.previewable && <button className="btn-ghost min-h-8 px-1.5" onClick={() => openPreview(v)} aria-label="Xem hóa đơn đã ký" title="Xem trước"><Eye className="size-4" /></button>}
                <button className="btn-ghost min-h-8 px-1.5" onClick={() => downloadFile(`/documents/versions/${v.id}/download`, v.originalName)} aria-label="Tải xuống hóa đơn đã ký"><Download className="size-4" /></button>
              </li>
            );
          })}
        </ul>
      )}
      {drafts.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {drafts.map((d) => {
            const v = d.versions[0];
            return (
              <li key={d.id} className="flex items-center gap-2 rounded-md border border-line bg-paper px-2.5 py-2 text-sm">
                <FileText className="size-4 shrink-0 text-amber" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{v.originalName}</span>
                  <span className="block text-xs text-muted">Bản {v.versionNo} · {v.uploadedByName} · {fDateTime(v.uploadedAt)}</span>
                </span>
                {v.previewable && <button className="btn-ghost min-h-8 px-1.5" onClick={() => openPreview(v)} aria-label="Xem trước hóa đơn nháp" title="Xem trước"><Eye className="size-4" /></button>}
                <button className="btn-ghost min-h-8 px-1.5" onClick={() => downloadFile(`/documents/versions/${v.id}/download`, v.originalName)} aria-label="Tải xuống hóa đơn nháp"><Download className="size-4" /></button>
                {can.uploadDraftInvoice && (
                  <label className="btn-ghost min-h-8 px-1.5 cursor-pointer" title="Tải bản nháp mới (cần duyệt lại)">
                    <Upload className="size-4" /><span className="sr-only">Tải bản nháp mới</span>
                    <input type="file" className="sr-only" onChange={(e) => { uploadDraft(e.target.files, d.id); e.target.value = ''; }} />
                  </label>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {step === 'REJECTED' && (
        <div className="mt-3 rounded-md border border-seal/30 bg-seal-50 px-3 py-2 text-sm text-seal" role="status">
          <div className="font-medium">Yêu cầu sửa · {t.draftRejectedByName}</div>
          <div className="text-lead">{t.draftRejectReason}</div>
          <div className="mt-0.5 text-xs text-muted">{fDateTime(t.draftRejectedAt)} · kế toán tải bản đã sửa để duyệt lại</div>
        </div>
      )}
      {t.draftApprovedAt && step !== 'DONE' && step !== 'NOT_NEEDED' && (
        <p className="mt-2 flex items-center gap-1.5 text-sm text-jade"><CheckCircle2 className="size-4" /> Đã duyệt nháp: {t.draftApprovedByName}</p>
      )}
      <div className="mt-4 flex flex-col gap-2">
        {can.approveDraft && t.hasDraftInvoice && (
          <button className="btn-success" disabled={!!busy} onClick={() => run('approve-draft', {}, 'Đã duyệt hóa đơn nháp, kế toán có thể ký')}>
            {busy === 'approve-draft' ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} Duyệt hóa đơn nháp
          </button>
        )}
        {can.uploadDraftInvoice && step === 'REJECTED' && drafts[0] && (
          <label className={clsx('btn-primary cursor-pointer', busy && 'pointer-events-none opacity-60')}>
            {busy === 'upload' ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} Tải bản nháp đã sửa
            <input type="file" className="sr-only" onChange={(e) => { uploadDraft(e.target.files, drafts[0].id); e.target.value = ''; }} />
          </label>
        )}
        {can.rejectDraft && t.hasDraftInvoice && <button className="btn-secondary" onClick={() => setDlg('reject')}><Undo2 className="size-4" /> Yêu cầu sửa nháp</button>}
        {can.uploadDraftInvoice && !t.hasDraftInvoice && (
          <label className={clsx('btn-primary cursor-pointer', busy && 'pointer-events-none opacity-60')}>
            {busy === 'upload' ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} Tải hóa đơn nháp
            <input type="file" className="sr-only" onChange={(e) => { uploadDraft(e.target.files); e.target.value = ''; }} />
          </label>
        )}
        {can.invoice && step === 'READY' && (
          <button className="btn-success" onClick={() => setDlg('invoice')}><FileText className="size-4" /> Đã ký, xác nhận xuất hóa đơn</button>
        )}
        {can.invoice && !t.hasDraftInvoice && <button className="btn-ghost" onClick={() => { setErr(null); setDlg('none'); }}>Không cần hóa đơn</button>}
        {can.handoverProduction && <button className={t.orderStage ? 'btn-secondary' : 'btn-primary'} onClick={() => { setErr(null); setDlg('handover'); }}><Send className="size-4" /> Đề nghị xuất hóa đơn</button>}
        {can.reportWrongInvoice && <button className="btn-secondary text-seal" onClick={() => setDlg('wrong')}><AlertTriangle className="size-4" /> Báo hóa đơn sai</button>}
        {can.undoInvoice && <button className="btn-ghost" onClick={() => setDlg('undo')}><Undo2 className="size-4" /> Hoàn tác</button>}
        {step === 'NO_DRAFT' && !can.uploadDraftInvoice && <p className="text-center text-xs text-muted">Đang chờ kế toán tải hóa đơn nháp.</p>}
        {step === 'REJECTED' && !can.uploadDraftInvoice && <p className="text-center text-xs text-muted">Đang chờ kế toán sửa và tải bản nháp mới.</p>}
        {step === 'PENDING' && !can.approveDraft && <p className="text-center text-xs text-muted">Chờ người giao việc, người chịu trách nhiệm hoặc kế toán trưởng duyệt bản nháp.</p>}
        {step === 'READY' && !can.invoice && <p className="text-center text-xs text-muted">Kế toán có thể ký và xuất hóa đơn.</p>}
      </div>
      <Modal
        open={dlg === 'handover'}
        onClose={() => setDlg(null)}
        title="Đề nghị xuất hóa đơn"
        footer={<><button className="btn-secondary" onClick={() => setDlg(null)}>Hủy</button><button className="btn-primary" disabled={!!busy} onClick={() => run('handover', {}, 'Đã báo kế toán')}>{busy && <Loader2 className="size-4 animate-spin" />} Gửi đề nghị</button></>}
      >
        <ErrorBox error={err} />
        <p className="text-sm">Đề nghị phòng kế toán xuất hóa đơn cho việc {t.code} của <b className="font-medium">{t.customer?.name}</b>. Kế toán được báo và thấy việc trong mục <b className="font-medium">Hóa đơn</b>; công việc vẫn tiếp tục như bình thường.</p>
        {t.orderStage && <p className="mt-2 text-sm text-muted">Việc được duyệt hoàn thành sẽ tự sang kế toán, không cần bấm nút này.</p>}
      </Modal>
      <Modal
        open={dlg === 'none'}
        onClose={() => setDlg(null)}
        title="Không cần hóa đơn"
        footer={<><button className="btn-secondary" onClick={() => setDlg(null)}>Hủy</button><button className="btn-primary" disabled={!!busy} onClick={() => run('no-invoice', {}, 'Đã ghi nhận không cần hóa đơn')}>{busy && <Loader2 className="size-4 animate-spin" />} Xác nhận</button></>}
      >
        <ErrorBox error={err} />
        <p className="text-sm">Dùng cho việc không thu tiền, ví dụ bảo hành miễn phí. Việc {t.code} sẽ rời khỏi mục Hóa đơn.</p>
      </Modal>
      <SignedInvoiceDialog task={t} open={dlg === 'invoice'} onClose={() => setDlg(null)} onDone={(r) => { refresh(r); toast('Đã ghi nhận xuất hóa đơn'); setDlg(null); }} />
      <ReasonDialog open={dlg === 'reject'} onClose={() => setDlg(null)} title="Yêu cầu sửa hóa đơn nháp" label="Sai ở đâu, cần sửa gì?" confirmLabel="Gửi kế toán" onConfirm={(r) => run('reject-draft', { reason: r }, 'Đã báo kế toán sửa hóa đơn nháp')} />
      {previewModal}
      <ReasonDialog open={dlg === 'wrong'} onClose={() => setDlg(null)} title="Báo hóa đơn đã ký bị sai" label="Sai ở đâu? Việc sẽ quay lại mục Hóa đơn để kế toán làm hóa đơn điều chỉnh hoặc thay thế, duyệt lại rồi ký số mới." tone="danger" confirmLabel="Gửi kế toán" onConfirm={(r) => run('report-wrong-invoice', { reason: r }, 'Đã báo kế toán làm lại hóa đơn')} />
      <ReasonDialog open={dlg === 'undo'} onClose={() => setDlg(null)} title="Hoàn tác hóa đơn" label="Lý do" confirmLabel="Hoàn tác" onConfirm={(r) => run('undo-invoice', { reason: r }, 'Việc đã quay lại mục Hóa đơn')} />
    </section>
  );
}

// ---------------- Cột phải: thao tác ----------------
function ActionsCard({ t, goTab }: { t: any; goTab: (k: TabKey) => void }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const [dlg, setDlg] = useState<string | null>(null);
  const [share, setShare] = useState(false);
  const can = t.can;
  const done = (msg: string) => (r: any) => {
    qc.setQueryData(['task', t.id], r);
    qc.invalidateQueries({ queryKey: ['tasks'] });
    qc.invalidateQueries({ queryKey: ['approval-count'] });
    qc.invalidateQueries({ queryKey: ['history', t.id] });
    toast(msg);
  };
  const act = async (path: string, body: object, msg: string) => done(msg)(await api.post(`/tasks/${t.id}/${path}`, body));
  const any = Object.entries(can).some(([k, v]) => v && !['view', 'comment', 'seeInternalNote', 'uploadAssignment', 'uploadExecution', 'uploadAcceptance'].includes(k));
  return (
    <section className="card p-4">
      <div className="mb-3">
        <div className="flex items-center justify-between text-sm"><span className="text-muted">Tiến độ</span></div>
        <Progress value={t.progressPercent} tone={t.status === 'COMPLETED' ? 'jade' : 'ink'} />
      </div>
      <dl className="mb-4 grid grid-cols-2 gap-y-2 text-sm">
        <dt className="text-muted">Ngày giao</dt><dd className="text-right tabular">{fDate(t.assignedAt)}</dd>
        {t.startDate && <><dt className="text-muted">Bắt đầu</dt><dd className="text-right tabular">{fDate(t.startDate)}</dd></>}
        <dt className="text-muted">Thời hạn</dt><dd className={clsx('text-right tabular', t.isOverdue && 'font-medium text-seal')}>{fDateTime(t.dueAt)}</dd>
        {t.completedAt && <><dt className="text-muted">Hoàn thành</dt><dd className="text-right tabular text-jade">{fDateTime(t.completedAt)}</dd></>}
        <dt className="text-muted">Phòng ban</dt><dd className="text-right">{t.department?.name ?? '—'}</dd>
      </dl>
      {t.status === 'PENDING_APPROVAL' && (
        <p className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber">Đang chờ {t.approvalSteps.find((s: any) => s.order === t.currentApprovalStep)?.approverName} phê duyệt (bước {t.currentApprovalStep}/{t.approvalSteps.length})</p>
      )}
      {t.isRework && t.status === 'IN_PROGRESS' && (
        <p className="mb-3 rounded-md bg-seal-50 px-3 py-2 text-sm text-seal">Kết quả bị từ chối. Xem lý do ở thẻ Phê duyệt, bổ sung rồi gửi lại.</p>
      )}
      <div className="flex flex-col gap-2">
        {can.accept && <button className="btn-primary" onClick={() => act('accept', {}, 'Đã tiếp nhận công việc')}><Play className="size-4" /> Tiếp nhận và bắt đầu</button>}
        {can.updateProgress && <button className="btn-secondary" onClick={() => goTab('progress')}><Pencil className="size-4" /> Cập nhật tiến độ</button>}
        {can.submit && <button className="btn-primary" onClick={() => setDlg('submit')}><Send className="size-4" /> Gửi kết quả chờ phê duyệt</button>}
        {(can.approve || can.approveOnBehalf) && (
          <div className="grid grid-cols-2 gap-2">
            <button className="btn-success" onClick={() => setDlg('approve')}><Check className="size-4" /> Phê duyệt</button>
            <button className="btn-danger" onClick={() => setDlg('reject')}><X className="size-4" /> Từ chối</button>
          </div>
        )}
        {can.withdraw && <button className="btn-secondary" onClick={() => act('withdraw', {}, 'Đã rút lại kết quả')}><Undo2 className="size-4" /> Rút lại kết quả</button>}
        {can.edit && <Link to={`/tasks/${t.id}/edit`} className="btn-secondary"><Pencil className="size-4" /> Sửa công việc</Link>}
        {can.transfer && <button className="btn-secondary" onClick={() => setDlg('transfer')}><ArrowLeftRight className="size-4" /> Chuyển giao</button>}
        {can.requestTransfer && !can.transfer && <button className="btn-secondary" onClick={() => setDlg('requestTransfer')}><ArrowLeftRight className="size-4" /> Đề xuất chuyển giao</button>}
        {can.hold && <button className="btn-secondary" onClick={() => setDlg('hold')}><Pause className="size-4" /> Tạm dừng</button>}
        {can.resume && <button className="btn-secondary" onClick={() => setDlg('resume')}><Play className="size-4" /> Tiếp tục</button>}
        {can.reopen && <button className="btn-secondary" onClick={() => setDlg('reopen')}><RotateCcw className="size-4" /> Mở lại</button>}
        {can.cancel && <button className="btn-ghost text-seal hover:bg-seal-50 hover:text-seal" onClick={() => setDlg('cancel')}><Ban className="size-4" /> Hủy công việc</button>}
        {can.delete && <button className="btn-ghost text-seal hover:bg-seal-50 hover:text-seal" onClick={() => setDlg('delete')}><Trash2 className="size-4" /> Xóa công việc</button>}
        <button className="btn-ghost" onClick={async () => { await (t.myRoles.isWatcher ? api.del(`/tasks/${t.id}/watch`) : api.post(`/tasks/${t.id}/watch`)); qc.invalidateQueries({ queryKey: ['task', t.id] }); }}>
          {t.myRoles.isWatcher ? <><EyeOff className="size-4" /> Bỏ theo dõi</> : <><Eye className="size-4" /> Theo dõi</>}
        </button>
        <button className="btn-ghost" onClick={() => setShare(true)}><MessageCircle className="size-4" /> Gửi vào tin nhắn</button>
        {!any && <p className="text-center text-xs text-muted">Bạn chỉ có quyền xem công việc này.</p>}
        {share && <ShareTaskDialog task={{ id: t.id, code: t.code, title: t.title, status: t.status, dueAt: t.dueAt }} onClose={() => setShare(false)} />}
      </div>

      <SubmitDialog open={dlg === 'submit'} onClose={() => setDlg(null)} t={t} onDone={done('Đã gửi kết quả chờ phê duyệt')} />
      <ReasonDialog open={dlg === 'approve'} onClose={() => setDlg(null)} title="Phê duyệt hoàn thành" label="Nhận xét (không bắt buộc)" required={false} tone="success" confirmLabel={t.currentApprovalStep < t.approvalSteps.length ? 'Duyệt và chuyển bước tiếp' : 'Phê duyệt hoàn thành'} onConfirm={(r) => act('approve', { comment: r || undefined }, 'Đã phê duyệt')}>
        {can.approveOnBehalf && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber">Bạn đang phê duyệt thay người phê duyệt của bước này. Thao tác được ghi nhật ký.</p>}
      </ReasonDialog>
      <ReasonDialog open={dlg === 'reject'} onClose={() => setDlg(null)} title="Từ chối nghiệm thu" label="Lý do từ chối, nội dung cần bổ sung" tone="danger" confirmLabel="Từ chối và trả về" onConfirm={(r) => act('reject', { reason: r }, 'Đã từ chối, công việc quay lại Đang thực hiện')} />
      <ReasonDialog open={dlg === 'hold'} onClose={() => setDlg(null)} title="Tạm dừng công việc" label="Lý do tạm dừng" confirmLabel="Tạm dừng" onConfirm={(r) => act('hold', { reason: r }, 'Đã tạm dừng')} />
      <ResumeDialog open={dlg === 'resume'} onClose={() => setDlg(null)} onConfirm={(b) => act('resume', b, 'Đã tiếp tục công việc')} />
      <ReasonDialog open={dlg === 'cancel'} onClose={() => setDlg(null)} title="Hủy công việc" label="Lý do hủy" tone="danger" confirmLabel="Hủy công việc" onConfirm={(r) => act('cancel', { reason: r }, 'Đã hủy công việc')} />
      <ReasonDialog open={dlg === 'reopen'} onClose={() => setDlg(null)} title="Mở lại công việc" label="Lý do mở lại" confirmLabel="Mở lại" onConfirm={(r) => act('reopen', { reason: r }, 'Đã mở lại công việc')} />
      <ReasonDialog open={dlg === 'requestTransfer'} onClose={() => setDlg(null)} title="Đề xuất chuyển giao" label="Lý do và người đề xuất nhận thay" confirmLabel="Gửi đề xuất" onConfirm={async (r) => { await api.post(`/tasks/${t.id}/transfer-request`, { reason: r }); toast('Đã gửi đề xuất tới người giao việc'); }} />
      <ReasonDialog open={dlg === 'delete'} onClose={() => setDlg(null)} title="Xóa công việc" label="Lý do xóa" tone="danger" confirmLabel="Xóa" onConfirm={async () => { await api.del(`/tasks/${t.id}`); qc.invalidateQueries({ queryKey: ['tasks'] }); toast('Đã xóa công việc'); nav('/tasks/all'); }}>
        <p className="text-sm">Công việc sẽ bị ẩn khỏi mọi danh sách. Lịch sử và nhật ký vẫn được giữ lại.</p>
      </ReasonDialog>
      <TransferDialog open={dlg === 'transfer'} onClose={() => setDlg(null)} t={t} onDone={done('Đã chuyển giao công việc')} />
    </section>
  );
}

function SubmitDialog({ open, onClose, t, onDone }: { open: boolean; onClose: () => void; t: any; onDone: (r: any) => void }) {
  const upload = useUploader(t.id);
  const [summary, setSummary] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const missing = (t.taskType.requiredDocuments as any[]).filter((r) => r.isRequired && r.category !== 'ASSIGNMENT');
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const ids: string[] = [];
      for (const f of files) ids.push((await upload(f, 'ACCEPTANCE')).versionId);
      onDone(await api.post(`/tasks/${t.id}/submit`, { summary, attachmentVersionIds: ids }));
      setSummary('');
      setFiles([]);
      onClose();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Gửi kết quả chờ phê duyệt" footer={<><button className="btn-secondary" onClick={onClose}>Hủy bỏ</button><button className="btn-primary" disabled={busy || summary.trim().length < 3} onClick={submit}>{busy && <Loader2 className="size-4 animate-spin" />} Gửi phê duyệt</button></>}>
      <div className="space-y-3">
        {missing.length > 0 && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber">Cần có đủ tài liệu bắt buộc ở thẻ Tài liệu: {missing.map((m) => m.name).join(', ')}</p>}
        <Field label="Tóm tắt kết quả thực hiện" required><textarea className="textarea" value={summary} onChange={(e) => setSummary(e.target.value)} /></Field>
        <Field label="Tài liệu nghiệm thu kèm theo"><input type="file" multiple className="block text-sm" onChange={(e) => setFiles(Array.from(e.target.files ?? []))} /></Field>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

function ResumeDialog({ open, onClose, onConfirm }: { open: boolean; onClose: () => void; onConfirm: (b: object) => Promise<unknown> }) {
  const [reason, setReason] = useState('');
  const [due, setDue] = useState('');
  const [err, setErr] = useState<unknown>(null);
  return (
    <Modal open={open} onClose={onClose} title="Tiếp tục công việc" footer={<><button className="btn-secondary" onClick={onClose}>Hủy bỏ</button><button className="btn-primary" onClick={async () => { try { await onConfirm({ reason: reason || undefined, dueAt: due ? new Date(due).toISOString() : undefined }); onClose(); } catch (e) { setErr(e); } }}>Tiếp tục</button></>}>
      <div className="space-y-3">
        <Field label="Thời hạn mới" hint="Bỏ trống để giữ nguyên thời hạn"><input type="datetime-local" className="input" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
        <Field label="Ghi chú"><textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

function TransferDialog({ open, onClose, t, onDone }: { open: boolean; onClose: () => void; t: any; onDone: (r: any) => void }) {
  const users = useQuery({ queryKey: ['assignable'], queryFn: () => api.get<UserLite[]>('/users/assignable'), enabled: open });
  const [to, setTo] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const owner = t.participants.find((p: any) => p.role === 'OWNER');
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Chuyển giao công việc"
      footer={<><button className="btn-secondary" onClick={onClose}>Hủy bỏ</button><button className="btn-primary" disabled={!to.length || reason.trim().length < 3} onClick={async () => { try { onDone(await api.post(`/tasks/${t.id}/transfer`, { toUserId: to[0], reason })); onClose(); } catch (e) { setErr(e); } }}>Chuyển giao</button></>}
    >
      <div className="space-y-3">
        <p className="text-sm">Người chịu trách nhiệm hiện tại: <b className="font-medium">{owner?.user.fullName}</b></p>
        <Field label="Chuyển cho" required><UserPicker users={users.data ?? []} value={to} onChange={setTo} multiple={false} exclude={[owner?.userId]} inline /></Field>
        <Field label="Lý do" required><textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

function PeopleCard({ t }: { t: any }) {
  const roles: [string, string][] = [['OWNER', 'Chịu trách nhiệm chính'], ['COLLABORATOR', 'Phối hợp'], ['SUPERVISOR', 'Giám sát'], ['APPROVER', 'Phê duyệt']];
  const Person = ({ name, sub, id }: { name: string; sub?: string; id?: string }) => (
    <li className="flex items-center gap-2"><Avatar name={name} userId={id} size="sm" /><span className="text-sm">{name}{sub && <span className="block text-xs text-muted">{sub}</span>}</span></li>
  );
  return (
    <section className="card p-4">
      <h2 className="mb-3 font-semibold text-ink">Người tham gia</h2>
      <div className="space-y-3">
        <div><h3 className="mb-1.5 text-xs font-semibold text-muted">Người giao việc</h3><ul><Person id={t.assigner.id} name={t.assigner.fullName} sub={t.assigner.position?.name} /></ul></div>
        {roles.map(([r, label]) => {
          const ps = t.participants.filter((p: any) => p.role === r);
          if (!ps.length) return null;
          return (
            <div key={r}>
              <h3 className="mb-1.5 text-xs font-semibold text-muted">{label}</h3>
              <ul className="space-y-1.5">{ps.map((p: any) => <Person key={p.userId} id={p.userId} name={p.user.fullName} sub={p.user.department?.name} />)}</ul>
            </div>
          );
        })}
        {t.watchers.length > 0 && (
          <div><h3 className="mb-1.5 text-xs font-semibold text-muted">Theo dõi</h3><ul className="space-y-1.5">{t.watchers.map((w: any) => <Person key={w.userId} id={w.userId} name={w.fullName ?? '—'} />)}</ul></div>
        )}
        {t.targets.some((x: any) => x.targetType !== 'USER') && (
          <p className="text-xs text-muted">Giao cho: {t.targets.map((x: any) => `${x.targetType === 'DEPARTMENT' ? 'phòng' : 'nhóm'} ${x.name}`).filter((_: any, i: number) => t.targets[i].targetType !== 'USER').join(', ')}</p>
        )}
      </div>
    </section>
  );
}
