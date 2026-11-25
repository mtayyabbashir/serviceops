'use client';
import { useState } from 'react';
import { Field } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { Badge, Button, Card, DataTable, EmptyState, PageHead, Stat } from '@/components/ui/primitives';
import { formatMoneyPaisa } from '@/lib/format';

const STATUSES = ['confirmed', 'checked_in', 'in_service', 'pending', 'no_show', 'cancelled', 'draft'];

export function GalleryClient() {
  const [open, setOpen] = useState(false);
  const toast = useToast();
  return (
    <main className="content">
      <PageHead
        eyebrow="DEVELOPER"
        title="UI components"
        subtitle="Ported prototype primitives (non-production only)"
      />
      <div className="grid four">
        <Stat label="Today's appointments" value="6" icon="calendar" detail="Example stat" />
        <Stat label="Awaiting" value="2" icon="clock" theme="blue" detail="Example" />
        <Stat
          label="Revenue"
          value={formatMoneyPaisa(10350000n)}
          icon="dollar"
          theme="gold"
          detail="From paisa"
        />
        <Stat label="Customers" value="30" icon="users" theme="purple" detail="Example" />
      </div>
      <div className="section-gap" />
      <Card title="Badges & buttons" subtitle="Status colours follow the prototype mapping">
        <p>
          {STATUSES.map((s) => (
            <Badge key={s} status={s} />
          ))}
        </p>
        <div className="head-btns">
          <Button icon="plus" onClick={() => setOpen(true)}>
            Open modal
          </Button>
          <Button variant="" icon="check" onClick={() => toast('Saved successfully')}>
            Success toast
          </Button>
          <Button variant="danger" icon="alert" onClick={() => toast('Something went wrong', true)}>
            Error toast
          </Button>
        </div>
      </Card>
      <div className="section-gap" />
      <Card title="Table" subtitle="data-table markup">
        <DataTable columns={['Customer', 'Service', 'Status']} rowCount={2} caption="Example appointments">
          <tr>
            <td>Ali Raza</td>
            <td>Dental Consultation</td>
            <td>
              <Badge status="confirmed" />
            </td>
          </tr>
          <tr>
            <td>Mariam Shah</td>
            <td>Scaling &amp; Polishing</td>
            <td>
              <Badge status="checked_in" />
            </td>
          </tr>
        </DataTable>
      </Card>
      <div className="section-gap" />
      <Card title="Empty state">
        <EmptyState title="Nothing to show" description="Add records or change your current filters." />
      </Card>
      <Modal
        open={open}
        title="Example form"
        subtitle="Labels are bound to inputs; Escape closes"
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button variant="" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button icon="check" onClick={() => setOpen(false)}>
              Save
            </Button>
          </>
        }
      >
        <div className="form-grid">
          <Field name="name" label="Full name" required />
          <Field name="email" label="Email" type="email" hint="We never share it" />
          <Field
            name="role"
            label="Role"
            type="select"
            options={[
              ['receptionist', 'Receptionist'],
              ['cashier', 'Cashier'],
            ]}
          />
          <Field
            name="notes"
            label="Notes"
            type="textarea"
            className="full"
            error="Example validation message"
          />
        </div>
      </Modal>
    </main>
  );
}
