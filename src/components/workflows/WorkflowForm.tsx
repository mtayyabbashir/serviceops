'use client';

import { useRef, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { changeWorkflow, processWorkflows } from '@/modules/workflows/actions';
import { events, eventConditions } from '@/modules/workflows/schema';
import { humanize } from '@/lib/format';

type Rule = {
  name?: string;
  trigger_event?: string;
  event_value?: string;
  branch_id?: string | null;
  action_kind?: string;
  title?: string;
  body?: string;
  priority?: string;
  assignee_id?: string;
  delay_minutes?: number;
  due_hours?: number;
  requires_approval?: boolean;
  task_requires_approval?: boolean;
};
type Option = { id: string; name: string };

export function RuleFields({
  rule,
  branches,
  assignees,
}: {
  rule?: Rule;
  branches: Option[];
  assignees: Option[];
}) {
  const [event, setEvent] = useState<keyof typeof eventConditions>(
    (rule?.trigger_event as keyof typeof eventConditions) ?? 'appointment.created',
  );
  const [condition, setCondition] = useState(rule?.event_value ?? '');
  return (
    <div className="form-grid">
      <label>
        Rule name
        <input className="input" name="name" required maxLength={100} defaultValue={rule?.name} />
      </label>
      <label>
        Trigger
        <select
          className="input"
          aria-label="Trigger"
          name="event"
          value={event}
          onChange={(e) => {
            setEvent(e.target.value as keyof typeof eventConditions);
            setCondition('');
          }}
        >
          {events.map((v) => (
            <option key={v} value={v}>
              {humanize(v)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Condition
        <select
          className="input"
          aria-label="Condition"
          name="eventValue"
          value={condition}
          onChange={(e) => setCondition(e.target.value)}
        >
          <option value="">Any matching event</option>
          {eventConditions[event].map((v) => (
            <option key={v} value={v}>
              {humanize(v)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Branch filter / task destination
        <select name="branchId" className="input" defaultValue={rule?.branch_id ?? ''}>
          <option value="">All branches (alert only)</option>
          {branches.map((b) => (
            <option value={b.id} key={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Action
        <select className="input" name="action" defaultValue={rule?.action_kind ?? 'alert'}>
          <option value="alert">Internal alert</option>
          <option value="create_task">Create task</option>
        </select>
      </label>
      <label>
        Recipient
        <select name="assigneeId" className="input" required defaultValue={rule?.assignee_id ?? ''}>
          <option value="">Select eligible team member</option>
          {assignees.map((a) => (
            <option value={a.id} key={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Action title
        <input className="input" name="title" maxLength={150} required defaultValue={rule?.title} />
      </label>
      <label>
        Action details
        <textarea name="body" className="input" maxLength={500} defaultValue={rule?.body} />
      </label>
      <label>
        Priority
        <select name="priority" className="input" defaultValue={rule?.priority ?? 'medium'}>
          {['low', 'medium', 'high', 'urgent'].map((v) => (
            <option key={v} value={v}>
              {humanize(v)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Delay (minutes)
        <input
          className="input"
          name="delayMinutes"
          type="number"
          min={0}
          max={10080}
          required
          defaultValue={rule?.delay_minutes ?? 0}
        />
      </label>
      <label>
        Task due in hours
        <input
          className="input"
          name="dueHours"
          type="number"
          min={1}
          max={720}
          required
          defaultValue={rule?.due_hours ?? 24}
        />
      </label>
      <label>
        <input name="requiresApproval" type="checkbox" defaultChecked={rule?.requires_approval} /> Require
        independent approval before action
      </label>
      <label>
        <input name="taskRequiresApproval" type="checkbox" defaultChecked={rule?.task_requires_approval} />{' '}
        Require approval when the created task is submitted
      </label>
    </div>
  );
}

export function WorkflowForm({
  tenant,
  op,
  label,
  fixed = {},
  children,
}: {
  tenant: string;
  op: string;
  label: string;
  fixed?: Record<string, string | number>;
  children?: ReactNode;
}) {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState('');
  const retry = useRef<{ payload: string; key: string } | null>(null);
  const router = useRouter();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const data = new FormData(form);
        const field = (name: string) => String(data.get(name) ?? '');
        const payload: Record<string, unknown> = { op, ...fixed };
        if (op === 'create' || op === 'edit')
          Object.assign(payload, {
            name: field('name'),
            event: field('event'),
            eventValue: field('eventValue'),
            branchId: field('branchId'),
            action: field('action'),
            title: field('title'),
            body: field('body'),
            priority: field('priority'),
            assigneeId: field('assigneeId'),
            delayMinutes: Number(field('delayMinutes')),
            dueHours: Number(field('dueHours')),
            requiresApproval: data.has('requiresApproval'),
            taskRequiresApproval: data.has('taskRequiresApproval'),
          });
        if (['approve', 'reject', 'retry', 'cancel'].includes(op)) payload.note = field('note');
        if (!['create', 'edit'].includes(op) && !window.confirm(label + '?')) return;
        const serialized = JSON.stringify(payload);
        const key = retry.current?.payload === serialized ? retry.current.key : crypto.randomUUID();
        retry.current = { payload: serialized, key };
        start(async () => {
          try {
            const r =
              op === 'process'
                ? await processWorkflows(tenant)
                : await changeWorkflow({ tenant, key, payload });
            setMessage(r.message);
            if (r.ok) {
              retry.current = null;
              if (op === 'create') form.reset();
              router.refresh();
            }
          } catch {
            setMessage('Request interrupted. Try again.');
          }
        });
      }}
    >
      <fieldset disabled={pending}>
        {children}
        <button type="submit" className="btn primary">
          {pending ? 'Working…' : label}
        </button>
      </fieldset>
      <p role="status">{message}</p>
    </form>
  );
}
