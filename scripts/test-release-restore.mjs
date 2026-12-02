// Restore a synthetic release backup into an empty database on the local Supabase Docker stack.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

const container = 'supabase_db_serviceops';
const source = 'postgres';
const target = 'serviceops_restore_' + randomUUID().replaceAll('-', '');
const pgConnection = ['--host=127.0.0.1', '--port=5432', '--username=supabase_admin', '--no-password'];
const dockerSocket = 'unix:///var/run/docker.sock';

function docker(label, args, input) {
  try {
    return execFileSync('docker', ['--host', dockerSocket, ...args], {
      encoding: 'utf8',
      input,
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 180_000,
    }).trim();
  } catch (error) {
    // Never print raw database output, SQL, object names, row values, or connection details.
    // Fixed categories and numeric archive entry IDs are safe on the disposable stack.
    const stderr = typeof error.stderr === 'string' ? error.stderr : '';
    const categories = [
      [/permission denied|must be (?:owner|superuser)/i, 'permission or ownership'],
      [/already exists|duplicate key/i, 'duplicate object or row'],
      [/does not exist|undefined (?:table|function|object)/i, 'missing dependency'],
      [/can only be (?:created|installed|loaded)|can only schedule jobs/i, 'extension database restriction'],
      [/extension .* is not available|could not open extension control file/i, 'extension unavailable'],
      [/violates .* constraint/i, 'constraint violation'],
      [/could not open|could not read|unexpected end of file/i, 'archive or file input'],
      [/connection refused|could not connect|authentication failed/i, 'database connection'],
    ];
    const category = categories.find(([pattern]) => pattern.test(stderr))?.[1] ?? 'unclassified';
    const entry = stderr.match(/from TOC entry (\d{1,10});/i)?.[1];
    const details = entry ? category + '; archive entry ' + entry : category;
    throw new Error(label + ' failed (' + details + '). PostgreSQL output was omitted.');
  }
}

function inContainer(label, args, input) {
  return docker(label, ['exec', '-i', container, ...args], input);
}

function postgres(label, command, options, input) {
  return inContainer(
    label,
    [
      'sh',
      '-ceu',
      'unset PGHOSTADDR PGSERVICE PGOPTIONS; export PGPASSWORD="${POSTGRES_PASSWORD:?}"; exec "$@"',
      'serviceops-restore',
      command,
      ...pgConnection,
      ...options,
    ],
    input,
  );
}

function query(label, database, sql) {
  return postgres(label, 'psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1', '--dbname=' + database, '-c', sql]);
}

const representativeTables = {
  migrations: 'select version from supabase_migrations.schema_migrations',
  identities: 'select id, aud, role from auth.users',
  memberships: 'select id, tenant_id, user_id, status from public.memberships',
  tenants: 'select id, slug, status, settings from public.tenants',
  branches: 'select id, tenant_id, time_zone from public.branches',
  customers: 'select id, tenant_id, preferred_branch_id, status from public.customers',
  appointments: 'select id, tenant_id, branch_id, customer_id, starts_at, status from public.appointments',
  invoices: 'select id, tenant_id, appointment_id, total_paisa, paid_paisa from public.invoices',
  payments: 'select id, tenant_id, invoice_id, amount_paisa from public.payment_records',
  refunds: 'select id, tenant_id, invoice_id, amount_paisa from public.payment_refunds',
  stock: 'select id, tenant_id, branch_id, on_hand from public.inventory_items',
  movements: 'select id, tenant_id, branch_id, item_id, delta from public.inventory_movements',
};

function readEvidence(database) {
  const digests = Object.entries(representativeTables).map(
    ([name, sql]) =>
      `'${name}', (select jsonb_build_array(count(*), md5(coalesce(string_agg(fingerprint, '' order by fingerprint), '')))
                  from (select md5(to_jsonb(record)::text) as fingerprint from (${sql}) record) fingerprints)`,
  );
  const summarySql = `select jsonb_build_object(
    ${digests.join(',\n')},
    'invoice_mismatches', (select count(*) from public.invoices i where i.paid_paisa <>
      coalesce((select sum(p.amount_paisa) from public.payment_records p where p.invoice_id = i.id), 0)
      - coalesce((select sum(r.amount_paisa) from public.payment_refunds r where r.invoice_id = i.id), 0)),
    'stock_mismatches', (select count(*) from public.inventory_items i where i.on_hand <>
      coalesce((select sum(m.delta) from public.inventory_movements m where m.item_id = i.id), 0)),
    'customers_rls', (select relrowsecurity from pg_class where oid = 'public.customers'::regclass),
    'inventory_index', to_regclass('public.inventory_movements_item_history_idx') is not null
  )`;
  return JSON.parse(query('Read representative row and schema checks', database, summarySql));
}

function checkTenantIsolation(database) {
  const result = query(
    'Check restored customer read policy',
    database,
    `begin;
     set local role authenticated;
     set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated","aal":"aal2"}';
     select count(*) > 0 and bool_and(tenant_id = '11111111-1111-4111-8111-111111111111')
       from public.customers;
     rollback;`,
  );
  assert.equal(result, 't', 'Seeded owner must see their customers and no other tenant');
}

function verifyDisposableSource() {
  assert.equal(process.env.SERVICEOPS_DISPOSABLE_DB, '1', 'An explicit disposable DB flag is required');
  assert.equal(process.argv.length, 2, 'The restore drill accepts no target or connection arguments');
  // Docker is contacted over the local socket explicitly. Connection parameters inside the
  // verified container are fixed to loopback and never read from the host environment.
  const image = docker('Find the local ServiceOps Supabase DB container', [
    'inspect',
    '--format={{.Config.Image}}',
    container,
  ]);
  assert.match(image, /^(?:(?:public\.ecr\.aws|docker\.io)\/)?supabase\/postgres:/);
  const guard = query(
    'Verify the local PostgreSQL development marker',
    source,
    `select current_database() = 'postgres'
      and inet_server_addr() = '127.0.0.1'::inet
      and coalesce(current_setting('app.settings.jwt_secret', true), '') =
        'super-secret-jwt-token-with-at-least-32-characters-long'`,
  );
  assert.equal(guard, 't', 'The database did not identify itself as the local Supabase stack');
}

function run() {
  verifyDisposableSource();
  const before = readEvidence(source);
  assert.ok(
    before.tenants[0] >= 2 && before.identities[0] > 0 && before.customers[0] > 0,
    'Missing seed data',
  );
  for (const table of ['appointments', 'invoices', 'payments', 'refunds', 'stock', 'movements']) {
    assert.ok(before[table][0] > 0, 'Missing representative rows in ' + table);
  }
  checkTenantIsolation(source);

  const scratch = inContainer('Create a private archive directory', [
    'mktemp',
    '-d',
    '/tmp/serviceops-restore.XXXXXXXX',
  ]);
  assert.match(scratch, /^\/tmp\/serviceops-restore\.[A-Za-z0-9]{8}$/);
  const archive = scratch + '/postgres.dump';
  let created = false;

  try {
    const began = performance.now();
    postgres('Dump source schema and data', 'pg_dump', [
      '--format=custom',
      '--exclude-schema=cron',
      '--file=' + archive,
      '--dbname=' + source,
    ]);
    const dumpMs = performance.now() - began;
    const bytes = Number(inContainer('Measure the backup archive', ['stat', '-c', '%s', archive]));
    assert.ok(bytes > 0, 'Backup archive is empty');

    // pg_cron can only be installed in its configured database. Its job catalog is deliberately
    // excluded in this same-cluster drill so no schedulers can run in the restore target.
    const toc = inContainer('Read the backup table of contents', ['pg_restore', '--list', archive]);
    const restoreList = toc
      .split('\n')
      .filter(
        (line) => !/^\d+; \d+ \d+ (?:EXTENSION - pg_cron|COMMENT - EXTENSION pg_cron)(?:\s|$)/.test(line),
      )
      .join('\n');

    // Keep the selection list in the private scratch directory. pg_restore opens --use-list
    // as a file; avoid relying on the Docker exec stdin device being reopenable.
    const listPath = scratch + '/restore.list';
    inContainer(
      'Write the private restore selection list',
      ['sh', '-ceu', 'umask 077; cat > "$1"', 'serviceops-restore', listPath],
      restoreList + '\n',
    );

    const restoreBegan = performance.now();
    postgres('Create an empty restore target', 'createdb', [
      '--maintenance-db=' + source,
      '--template=template0',
      target,
    ]);
    created = true;
    postgres(
      'Restore schema and data',
      'pg_restore',
      [
        '--exit-on-error',
        '--single-transaction',
        '--use-list=' + listPath,
        '--dbname=' + target,
        archive,
      ],
    );
    const restoreMs = performance.now() - restoreBegan;

    const after = readEvidence(target);
    assert.deepEqual(after, before, 'Restored row and schema checks differ from the source');
    assert.equal(after.invoice_mismatches, 0, 'An invoice does not reconcile with its restored ledger');
    assert.equal(after.stock_mismatches, 0, 'An item does not reconcile with its restored stock ledger');
    assert.equal(after.customers_rls, true, 'Customer row-level security is disabled');
    assert.equal(after.inventory_index, true, 'The inventory history index is missing');
    checkTenantIsolation(target);

    const counts = Object.keys(representativeTables).map((name) => name + '=' + after[name][0]);
    console.log('PASS restored representative rows, ledger reconciliation, customer RLS and inventory index');
    console.log(
      `Archive ${bytes} bytes. Dump ${Math.round(dumpMs)} ms. Restore ${Math.round(restoreMs)} ms.`,
    );
    console.log('Row counts ' + counts.join(', '));
  } finally {
    try {
      if (created)
        postgres('Remove the throwaway database', 'dropdb', ['--maintenance-db=' + source, target]);
    } finally {
      inContainer('Remove the private archive directory', ['rm', '-r', '--', scratch]);
    }
  }
}

try {
  run();
} catch (error) {
  // Assertion payloads can include digests. A short diagnostic is enough for normal drill output.
  console.error('Restore drill failed. ' + String(error.message).split('\n')[0]);
  process.exitCode = 1;
}
