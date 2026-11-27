'use client';

import { useState, useTransition } from 'react';
import { Button, Card, PageHead } from '@/components/ui/primitives';
import { createDemoAccount } from '@/modules/platform/demo-actions';
import { DEMO_ROSTER, type DemoKey } from '@/modules/platform/demo-roster';

type Credential = { email: string; password: string; mode: string };
const label = (s: string) => s.replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export function DemoAccountsManager({ enabled }: { enabled: boolean }) {
  const [issued, setIssued] = useState<Partial<Record<DemoKey, Credential>>>({});
  const [errors, setErrors] = useState<Partial<Record<DemoKey, string>>>({});
  const [pending, startTransition] = useTransition();
  const [progress, setProgress] = useState('');

  async function generate(keys: readonly DemoKey[]) {
    if (pending || !enabled) return;
    setErrors({});
    startTransition(async () => {
      for (const [i, key] of keys.entries()) {
        setProgress(`Provisioning ${i + 1} of ${keys.length}…`);
        const result = await createDemoAccount(key);
        if (result.ok) {
          setIssued((prev) => ({
            ...prev,
            [key]: {
              email: result.email,
              password: result.password,
              mode: result.mode,
            },
          }));
        } else {
          setErrors((prev) => ({ ...prev, [key]: result.error }));
        }
      }
      setProgress('');
    });
  }
  async function copyAll() {
    const text = DEMO_ROSTER.map((row) =>
      issued[row.key]
        ? `${row.role} | ${row.tenant} | ${issued[row.key]!.email} | ${issued[row.key]!.password}`
        : '',
    )
      .filter(Boolean)
      .join('\n');
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      /* The table can be selected manually. */
    }
  }

  return (
    <>
      <PageHead
        eyebrow="SAAS ADMIN CONSOLE"
        title="Staging test users"
        subtitle="Generate separate login credentials to test all role permissions. Accessible only to verified platform administrators."
      />
      <div className="info-box" style={{ marginBottom: 18 }}>
        <strong>Staging only.</strong> Every user receives a unique strong temporary password. Passwords
        appear once here and are not saved in this browser. Repeating Create rotates that test user&apos;s
        password. Your existing Platform Admin account is not changed.
      </div>
      {!enabled ? (
        <div className="warning-box" role="alert">
          Demo user provisioning is disabled in this environment. Enable it only in an isolated staging
          project.
        </div>
      ) : null}
      <Card
        title="Role-based accounts"
        subtitle="Elmwood Dental, Aura Skin and Momentum Physio"
        extra={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="" disabled={!Object.keys(issued).length} onClick={copyAll}>
              Copy credentials
            </Button>
            <Button disabled={!enabled || pending} onClick={() => generate(DEMO_ROSTER.map((r) => r.key))}>
              {pending ? progress || 'Generating…' : 'Generate all users'}
            </Button>
          </div>
        }
      >
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Role</th>
                <th>Business / branch</th>
                <th>Email</th>
                <th>Temporary password</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {DEMO_ROSTER.map((row) => (
                <tr key={row.key}>
                  <td>
                    <strong>{label(row.role)}</strong>
                  </td>
                  <td>
                    {row.tenant}
                    <br />
                    <small className="subtle">{row.branch ?? 'All branches'}</small>
                  </td>
                  <td>
                    <code>{row.email}</code>
                  </td>
                  <td>
                    {issued[row.key] ? (
                      <code style={{ userSelect: 'all' }}>{issued[row.key]!.password}</code>
                    ) : (
                      <span className="subtle">Not generated this session</span>
                    )}
                    {errors[row.key] ? (
                      <div className="field-error" role="alert">
                        {errors[row.key]}
                      </div>
                    ) : null}
                  </td>
                  <td>
                    <Button
                      size="sm"
                      variant=""
                      disabled={!enabled || pending}
                      onClick={() => generate([row.key])}
                    >
                      {issued[row.key] ? 'Rotate' : 'Create / reset'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <div style={{ marginTop: 16 }} className="info-box">
        To sign in, open <a href="/login">ServiceOps Login</a> in a private browser window. Business Admin
        roles require authenticator setup before accessing protected modules. If a password is lost, a
        verified Platform Admin can rotate it here.
      </div>
    </>
  );
}
