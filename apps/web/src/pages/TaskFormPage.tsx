import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Paperclip, Trash2 } from 'lucide-react';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ErrorBox, Field, PageHeader, Spinner, UserPicker, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fSize, toLocalInput } from '../lib/format';
import type { UserLite } from '../lib/types';
import { TypeOptions, typeLabel } from '../lib/taskTypes';
import { useRefData } from './TaskListPage';

type TargetKind = 'USER' | 'DEPARTMENT' | 'TEAM';
const REMINDER_CHOICES = [1, 3, 5, 7];

function Section({ title, children, hint }: { title: string; children: React.ReactNode; hint?: string }) {
  return (
    <section className="card p-5">
      <h2 className="font-semibold text-ink">{title}</h2>
      {hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}
      <div className="mt-4 grid gap-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}

export function TaskFormPage() {
  const { id } = useParams();
  const editing = !!id;
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { me } = useAuth();
  const ref = useRefData();
  const assignable = useQuery({ queryKey: ['assignable'], queryFn: () => api.get<UserLite[]>('/users/assignable') });
  const directory = useQuery({ queryKey: ['directory'], queryFn: () => api.get<UserLite[]>('/users/directory') });
  const teams = useQuery({ queryKey: ['teams'], queryFn: () => api.get('/teams') });
  const existing = useQuery({ queryKey: ['task', id], queryFn: () => api.get(`/tasks/${id}`), enabled: editing });

  const [f, setF] = useState<any>({
    title: '', taskTypeId: '', priorityId: '', description: '', objective: '', expectedOutput: '', acceptanceCriteria: '', internalNote: '',
    startDate: '', dueAt: '', departmentId: '', customFields: {} as Record<string, unknown>,
  });
  const [kind, setKind] = useState<TargetKind>('USER');
  const [assignees, setAssignees] = useState<string[]>([]);
  const [deptTarget, setDeptTarget] = useState('');
  const [teamTarget, setTeamTarget] = useState('');
  const [mode, setMode] = useState<'SHARED' | 'SPLIT'>('SHARED');
  const [ownerId, setOwnerId] = useState('');
  const [collabs, setCollabs] = useState<string[]>([]);
  const [supervisors, setSupervisors] = useState<string[]>([]);
  const [approvers, setApprovers] = useState<string[]>([]);
  const [watchers, setWatchers] = useState<string[]>([]);
  const [reminders, setReminders] = useState<number[]>([]);
  const [recurring, setRecurring] = useState<{ on: boolean; frequency: string; interval: number; durationDays: number }>({ on: false, frequency: 'WEEKLY', interval: 1, durationDays: 3 });
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const set = (k: string, v: unknown) => setF((x: any) => ({ ...x, [k]: v }));

  useEffect(() => {
    if (!editing && ref.priorities.length && !f.priorityId) set('priorityId', ref.priorities.find((p: any) => p.code === 'NORMAL')?.id ?? ref.priorities[0].id);
  }, [ref.priorities, ref.types]); // eslint-disable-line

  useEffect(() => {
    const t = existing.data;
    if (!t) return;
    setF({
      title: t.title, taskTypeId: t.taskTypeId, priorityId: t.priorityId, description: t.description ?? '', objective: t.objective ?? '',
      expectedOutput: t.expectedOutput ?? '', acceptanceCriteria: t.acceptanceCriteria ?? '', internalNote: t.internalNote ?? '',
      startDate: toLocalInput(t.startDate), dueAt: toLocalInput(t.dueAt), departmentId: t.departmentId ?? '', customFields: t.customFields ?? {},
    });
    setCollabs(t.participants.filter((p: any) => p.role === 'COLLABORATOR').map((p: any) => p.userId));
    setSupervisors(t.participants.filter((p: any) => p.role === 'SUPERVISOR').map((p: any) => p.userId));
    setWatchers(t.watchers.map((w: any) => w.userId));
    setReminders((t.reminderOffsets ?? []).map((m: number) => m / 1440));
  }, [existing.data]);

  const type = ref.types.find((t: any) => t.id === f.taskTypeId);
  const workers = useMemo(() => {
    if (kind === 'USER') return assignees;
    return [];
  }, [kind, assignees]);
  useEffect(() => {
    if (kind === 'USER' && assignees.length && !assignees.includes(ownerId)) setOwnerId(assignees[0]);
    if (!assignees.length) setOwnerId('');
  }, [assignees, kind]); // eslint-disable-line

  if (editing && existing.isLoading) return <Spinner />;
  if (editing && existing.data && !existing.data.can.edit) return <ErrorBox error={new Error('Bạn không có quyền sửa công việc này')} />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!f.dueAt) return setErr(new Error('Vui lòng chọn thời hạn hoàn thành'));
    const common = {
      title: f.title, priorityId: f.priorityId, description: f.description || undefined, objective: f.objective || undefined,
      expectedOutput: f.expectedOutput || undefined, acceptanceCriteria: f.acceptanceCriteria || undefined, internalNote: f.internalNote || undefined,
      startDate: f.startDate ? new Date(f.startDate).toISOString() : undefined, dueAt: new Date(f.dueAt).toISOString(),
      customFields: f.customFields, supervisorIds: supervisors, watcherIds: watchers, reminderDays: reminders.length ? reminders : undefined,
    };
    setBusy(true);
    try {
      let taskId: string;
      if (editing) {
        const r = await api.put(`/tasks/${id}`, { ...common, rowVersion: existing.data.rowVersion, collaboratorIds: collabs, startDate: f.startDate ? new Date(f.startDate).toISOString() : null });
        taskId = r.id;
      } else {
        const targets =
          kind === 'USER' ? assignees.map((u) => ({ type: 'USER', id: u })) : kind === 'DEPARTMENT' ? (deptTarget ? [{ type: 'DEPARTMENT', id: deptTarget }] : []) : teamTarget ? [{ type: 'TEAM', id: teamTarget }] : [];
        if (!targets.length) throw new Error('Vui lòng chọn người, phòng ban hoặc nhóm được giao');
        const r = await api.post('/tasks', {
          ...common,
          taskTypeId: f.taskTypeId,
          departmentId: f.departmentId || undefined,
          assignMode: kind === 'USER' ? mode : 'SHARED',
          targets,
          ownerId: kind === 'USER' && mode === 'SHARED' ? ownerId || undefined : undefined,
          collaboratorIds: collabs.filter((c) => !assignees.includes(c)),
          approverIds: approvers.length ? approvers : undefined,
          recurrence: type?.isRecurring && recurring.on ? { frequency: recurring.frequency, interval: recurring.interval, durationDays: recurring.durationDays } : undefined,
        });
        taskId = r.id;
      }
      for (const file of files) {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('category', 'ASSIGNMENT');
        await api.upload(`/tasks/${taskId}/documents`, fd).catch((e) => toast(`Không tải được ${file.name}: ${e.message}`, 'err'));
      }
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['task', taskId] });
      toast(editing ? 'Đã lưu thay đổi' : 'Đã giao việc và gửi thông báo');
      nav(`/tasks/${taskId}`);
    } catch (e) {
      setErr(e);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setBusy(false);
    }
  };

  const assignableUsers = assignable.data ?? [];
  const allUsers = directory.data ?? [];

  return (
    <form onSubmit={submit} className="mx-auto max-w-4xl space-y-5">
      <PageHeader title={editing ? `Sửa công việc ${existing.data?.code ?? ''}` : 'Giao việc mới'} subtitle={editing ? 'Người thực hiện sẽ nhận thông báo về thay đổi' : 'Người được giao sẽ nhận thông báo ngay khi lưu'} />
      <ErrorBox error={err} />

      <Section title="Nội dung công việc">
        <Field label="Tên công việc" required className="sm:col-span-2">
          <input className="input" value={f.title} onChange={(e) => set('title', e.target.value)} required minLength={3} maxLength={300} />
        </Field>
        <Field label="Loại công việc" required hint={type?.description}>
          <select className="input" value={f.taskTypeId} onChange={(e) => set('taskTypeId', e.target.value)} disabled={editing} required>
            {editing ? (
              <option value={f.taskTypeId}>{typeLabel(ref.types, f.taskTypeId) || existing.data?.taskType?.name}</option>
            ) : (
              <>
                <option value="" disabled>Chọn loại công việc…</option>
                <TypeOptions types={ref.types} departmentId={me?.department?.id} />
              </>
            )}
          </select>
        </Field>
        <Field label="Mức độ ưu tiên" required>
          <select className="input" value={f.priorityId} onChange={(e) => set('priorityId', e.target.value)} required>
            {ref.priorities.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Nội dung và mô tả chi tiết" className="sm:col-span-2">
          <textarea className="textarea min-h-32" value={f.description} onChange={(e) => set('description', e.target.value)} />
        </Field>
        <Field label="Mục tiêu cần đạt"><textarea className="textarea" value={f.objective} onChange={(e) => set('objective', e.target.value)} /></Field>
        <Field label="Yêu cầu đầu ra"><textarea className="textarea" value={f.expectedOutput} onChange={(e) => set('expectedOutput', e.target.value)} /></Field>
        <Field label="Tiêu chí đánh giá hoàn thành" className="sm:col-span-2"><textarea className="textarea" value={f.acceptanceCriteria} onChange={(e) => set('acceptanceCriteria', e.target.value)} /></Field>
        {type?.fields?.map((fd: any) => (
          <Field key={fd.id} label={fd.label} required={fd.isRequired}>
            {fd.fieldType === 'TEXTAREA' ? (
              <textarea className="textarea" value={(f.customFields[fd.fieldKey] as string) ?? ''} onChange={(e) => set('customFields', { ...f.customFields, [fd.fieldKey]: e.target.value })} required={fd.isRequired} />
            ) : fd.fieldType === 'SELECT' ? (
              <select className="input" value={(f.customFields[fd.fieldKey] as string) ?? ''} onChange={(e) => set('customFields', { ...f.customFields, [fd.fieldKey]: e.target.value })} required={fd.isRequired}>
                <option value="">— Chọn —</option>
                {(fd.options ?? []).map((o: string) => <option key={o}>{o}</option>)}
              </select>
            ) : fd.fieldType === 'CHECKBOX' ? (
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-ink" checked={!!f.customFields[fd.fieldKey]} onChange={(e) => set('customFields', { ...f.customFields, [fd.fieldKey]: e.target.checked })} /> Có</label>
            ) : (
              <input
                className="input"
                type={fd.fieldType === 'NUMBER' ? 'number' : fd.fieldType === 'DATE' ? 'date' : 'text'}
                value={(f.customFields[fd.fieldKey] as string) ?? ''}
                onChange={(e) => set('customFields', { ...f.customFields, [fd.fieldKey]: fd.fieldType === 'NUMBER' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value })}
                required={fd.isRequired}
              />
            )}
          </Field>
        ))}
        {type?.requiredDocuments?.length > 0 && (
          <div className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber sm:col-span-2">
            Tài liệu bắt buộc của loại việc này: {type.requiredDocuments.map((d: any) => `${d.name} (${d.category === 'ASSIGNMENT' ? 'khi giao' : d.category === 'EXECUTION' ? 'khi thực hiện' : 'khi nghiệm thu'})`).join('; ')}
          </div>
        )}
      </Section>

      <Section title="Thời gian">
        <Field label="Ngày bắt đầu"><input type="datetime-local" className="input" value={f.startDate} onChange={(e) => set('startDate', e.target.value)} /></Field>
        <Field label="Thời hạn hoàn thành" required><input type="datetime-local" className="input" value={f.dueAt} onChange={(e) => set('dueAt', e.target.value)} required /></Field>
        <Field label="Nhắc trước hạn" hint="Bỏ trống để dùng cài đặt mặc định" className="sm:col-span-2">
          <div className="flex flex-wrap gap-2">
            {REMINDER_CHOICES.map((d) => (
              <button type="button" key={d} onClick={() => setReminders((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d].sort((a, b) => a - b)))} className={`rounded-full border px-3 py-1.5 text-sm cursor-pointer ${reminders.includes(d) ? 'border-ink bg-ink text-white' : 'border-line bg-white'}`}>
                {d} ngày
              </button>
            ))}
          </div>
        </Field>
        {!editing && type?.isRecurring && (
          <div className="rounded-md border border-line p-3 sm:col-span-2">
            <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" className="size-4 accent-ink" checked={recurring.on} onChange={(e) => setRecurring({ ...recurring, on: e.target.checked })} /> Lặp lại định kỳ</label>
            {recurring.on && (
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <Field label="Chu kỳ">
                  <select className="input" value={recurring.frequency} onChange={(e) => setRecurring({ ...recurring, frequency: e.target.value })}>
                    <option value="DAILY">Hằng ngày</option><option value="WEEKLY">Hằng tuần</option><option value="MONTHLY">Hằng tháng</option>
                  </select>
                </Field>
                <Field label="Mỗi"><input type="number" min={1} max={12} className="input" value={recurring.interval} onChange={(e) => setRecurring({ ...recurring, interval: Number(e.target.value) })} /></Field>
                <Field label="Thời gian thực hiện (ngày)"><input type="number" min={1} max={365} className="input" value={recurring.durationDays} onChange={(e) => setRecurring({ ...recurring, durationDays: Number(e.target.value) })} /></Field>
              </div>
            )}
          </div>
        )}
      </Section>

      <Section title="Phân công" hint={editing ? 'Đổi người chịu trách nhiệm chính bằng chức năng Chuyển giao ở trang chi tiết.' : undefined}>
        {!editing && (
          <>
            <div className="sm:col-span-2">
              <span className="label">Giao cho</span>
              <div className="inline-flex rounded-md border border-line p-0.5" role="radiogroup">
                {([['USER', 'Cá nhân'], ['DEPARTMENT', 'Phòng ban'], ['TEAM', 'Nhóm']] as const).map(([k, l]) => (
                  <button type="button" role="radio" aria-checked={kind === k} key={k} onClick={() => setKind(k)} className={`rounded px-3 py-1.5 text-sm cursor-pointer ${kind === k ? 'bg-ink text-white' : 'text-muted'}`}>{l}</button>
                ))}
              </div>
            </div>
            {kind === 'USER' && (
              <>
                <Field label="Người được giao" required className="sm:col-span-2" hint={assignableUsers.length ? `Bạn có thể giao cho ${assignableUsers.length} người trong phạm vi quản lý` : 'Bạn chưa có nhân viên nào trong phạm vi để giao việc'}>
                  <UserPicker users={assignableUsers} value={assignees} onChange={setAssignees} />
                </Field>
                {assignees.length > 1 && (
                  <div className="sm:col-span-2 space-y-2 text-sm">
                    <label className="flex items-start gap-2"><input type="radio" className="mt-1 accent-ink" checked={mode === 'SHARED'} onChange={() => setMode('SHARED')} /> <span><b className="font-medium">Làm chung một công việc</b>: chọn một người chịu trách nhiệm chính, những người còn lại phối hợp.</span></label>
                    <label className="flex items-start gap-2"><input type="radio" className="mt-1 accent-ink" checked={mode === 'SPLIT'} onChange={() => setMode('SPLIT')} /> <span><b className="font-medium">Giao riêng cho từng người</b>: mỗi người nhận một công việc con, bạn theo dõi tiến độ chung ở công việc cha.</span></label>
                  </div>
                )}
                {assignees.length > 1 && mode === 'SHARED' && (
                  <Field label="Người chịu trách nhiệm chính" required>
                    <select className="input" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
                      {assignees.map((uid) => <option key={uid} value={uid}>{assignableUsers.find((u) => u.id === uid)?.fullName}</option>)}
                    </select>
                  </Field>
                )}
              </>
            )}
            {kind === 'DEPARTMENT' && (
              <Field label="Phòng ban thực hiện" required hint="Trưởng phòng sẽ là người chịu trách nhiệm chính và có thể chia việc tiếp">
                <select className="input" value={deptTarget} onChange={(e) => setDeptTarget(e.target.value)}>
                  <option value="">— Chọn phòng ban —</option>
                  {ref.departments.filter((d: any) => d.isActive).map((d: any) => <option key={d.id} value={d.id}>{d.name}{d.manager ? ` (${d.manager.fullName})` : ' (chưa có trưởng phòng)'}</option>)}
                </select>
              </Field>
            )}
            {kind === 'TEAM' && (
              <Field label="Nhóm thực hiện" required hint="Trưởng nhóm là người chịu trách nhiệm chính, thành viên là người phối hợp">
                <select className="input" value={teamTarget} onChange={(e) => setTeamTarget(e.target.value)}>
                  <option value="">— Chọn nhóm —</option>
                  {(teams.data ?? []).map((t: any) => <option key={t.id} value={t.id}>{t.name} ({t.members.length} người)</option>)}
                </select>
              </Field>
            )}
            {kind === 'USER' && (
              <Field label="Phòng ban thực hiện" hint="Mặc định theo phòng ban của người chịu trách nhiệm chính">
                <select className="input" value={f.departmentId} onChange={(e) => set('departmentId', e.target.value)}>
                  <option value="">— Tự động —</option>
                  {ref.departments.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </Field>
            )}
          </>
        )}
        {(editing || !(kind === 'USER' && mode === 'SPLIT' && assignees.length > 1)) && (
          <Field label="Người phối hợp thực hiện" className="sm:col-span-2">
            <UserPicker users={assignableUsers} value={collabs} onChange={setCollabs} exclude={[...workers, ...(editing ? existing.data.participants.filter((p: any) => p.role === 'OWNER').map((p: any) => p.userId) : [])]} />
          </Field>
        )}
        <Field label="Người giám sát"><UserPicker users={allUsers} value={supervisors} onChange={setSupervisors} /></Field>
        <Field label="Người theo dõi" hint="Nhận thông báo, không tham gia thực hiện"><UserPicker users={allUsers} value={watchers} onChange={setWatchers} /></Field>
        {!editing && (
          <Field
            label="Người phê duyệt"
            className="sm:col-span-2"
            hint={type?.workflow ? `Mặc định theo quy trình "${type.workflow.name}": ${type.workflow.steps.map((s: any) => s.name).join(' → ')}${type.allowCustomApprover ? '. Chọn người để thay thế quy trình mặc định (theo thứ tự cấp duyệt).' : ''}` : 'Mặc định: bạn (người giao việc) phê duyệt'}
          >
            {(!type?.workflow || type.allowCustomApprover) && <UserPicker users={allUsers} value={approvers} onChange={setApprovers} placeholder="Để trống để dùng quy trình mặc định" />}
          </Field>
        )}
      </Section>

      <Section title="Tài liệu và ghi chú">
        <Field label="Tài liệu giao việc" className="sm:col-span-2" hint="Word, PDF, Excel, PowerPoint, hình ảnh, ZIP">
          <input type="file" multiple className="block w-full text-sm file:btn-secondary file:mr-3" onChange={(e) => setFiles([...files, ...Array.from(e.target.files ?? [])])} />
          {files.length > 0 && (
            <ul className="mt-2 space-y-1">
              {files.map((fl, i) => (
                <li key={i} className="flex items-center gap-2 text-sm"><Paperclip className="size-4 text-muted" /> {fl.name} <span className="text-muted">({fSize(fl.size)})</span>
                  <button type="button" className="text-muted hover:text-seal cursor-pointer" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Bỏ ${fl.name}`}><Trash2 className="size-4" /></button>
                </li>
              ))}
            </ul>
          )}
        </Field>
        <Field label="Ghi chú nội bộ" className="sm:col-span-2" hint="Chỉ người giao việc, người phê duyệt và cấp quản lý nhìn thấy">
          <textarea className="textarea" value={f.internalNote} onChange={(e) => set('internalNote', e.target.value)} />
        </Field>
      </Section>

      <div className="sticky bottom-16 lg:bottom-0 z-10 -mx-4 flex justify-end gap-2 border-t border-line bg-paper/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-lg">
        <button type="button" className="btn-secondary" onClick={() => nav(-1)}>Hủy bỏ</button>
        <button className="btn-primary" disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" />} {editing ? 'Lưu thay đổi' : 'Giao việc'}</button>
      </div>
      {!editing && me && <p className="text-center text-xs text-muted">Người giao việc: {me.fullName}</p>}
    </form>
  );
}
