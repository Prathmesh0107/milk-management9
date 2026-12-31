import type { Row } from './deliveryRows';
import type { DayPlan } from './dayPlans';
import type { Product } from './delivery';
type Params = Record<string, unknown>;
export type Snapshot = { rows: Row[]; products: Product[]; plans: DayPlan[]; date: string; at: number };
export type Job = {
  key: string;
  scope: string;
  date: string;
  name: string;
  params: Params;
  status: 'waiting' | 'review' | 'failed';
  detail?: string;
};
export function minimal(rows: Row[], products: Product[], plans: DayPlan[], date: string): Snapshot {
  return {
    date,
    at: Date.now(),
    products,
    plans,
    rows: rows.map((r) => ({
      id: r.id,
      customer_id: r.customer_id,
      version: r.version,
      status: r.status,
      worker_id: r.worker_id,
      delivered_at: r.delivered_at,
      demo_batch_id: r.demo_batch_id,
      delivery_items: r.delivery_items,
      whatsapp_logs: null,
      customers: {
        name: r.customers.name,
        active: r.customers.active,
        language: r.customers.language,
        assigned_worker: r.customers.assigned_worker,
        paused_from: r.customers.paused_from,
        resume_on: r.customers.resume_on,
        route_order: r.customers.route_order,
        area: r.customers.area,
        phone: '',
        whatsapp: '',
        address: '',
        instructions: null,
      },
    })),
  };
}
let opening: Promise<IDBDatabase> | undefined;
function db() {
  return (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('milk-routes', 2);
    request.onupgradeneeded = () => {
      const d = request.result;
      d.createObjectStore('patches');
      if (d.objectStoreNames.contains('routes')) return;
      d.createObjectStore('routes');
      d.createObjectStore('jobs', { keyPath: 'key' }).createIndex('scope', 'scope');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
}
async function transaction<T>(
  store: string,
  mode: IDBTransactionMode,
  request: (s: IDBObjectStore) => IDBRequest<T>,
) {
  const database = await db();
  return new Promise<T>((resolve, reject) => {
    const tx = database.transaction(store, mode);
    const op = request(tx.objectStore(store));
    tx.oncomplete = () => resolve(op.result);
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}
// Store only changed stops during a route. A new snapshot supersedes all older deltas.
export async function cachePatch(scope: string, rows: Row[], date: string) {
  const small = minimal(rows, [], [], date);
  for (const row of small.rows)
    await transaction('patches', 'readwrite', (s) => s.put(row, [scope, date, row.id]));
}
const patchRange = (scope: string) => IDBKeyRange.bound([scope], [scope, []]);
async function dropPatches(scope: string) {
  await transaction('patches', 'readwrite', (s) => s.delete(patchRange(scope)));
}
export const cacheRoute = async (scope: string, data: Snapshot) => {
  const database = await db();
  return new Promise<void>((resolve, reject) => {
    const tx = database.transaction(['routes', 'patches'], 'readwrite');
    tx.objectStore('routes').put(data, scope);
    tx.objectStore('patches').delete(patchRange(scope));
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
};
export const forgetRoute = (scope: string) =>
  Promise.all([transaction('routes', 'readwrite', (s) => s.delete(scope)), dropPatches(scope)]);
export async function cachedRoute(scope: string, date: string) {
  const data: Snapshot | undefined = await transaction('routes', 'readonly', (s) => s.get(scope));
  if (!data || data.date !== date || Date.now() - data.at >= 86400000) return null;
  const patch: Row[] = await transaction('patches', 'readonly', (s) =>
    s.getAll(IDBKeyRange.bound([scope, date], [scope, date, []])),
  );
  const index = new Map(patch.map((r) => [r.id, r]));
  return { ...data, rows: data.rows.map((r) => index.get(r.id) ?? r) };
}
export const jobs = (scope: string): Promise<Job[]> =>
  transaction('jobs', 'readonly', (s) => s.index('scope').getAll(scope));
export const enqueue = (job: Job) => transaction('jobs', 'readwrite', (s) => s.add(job));
export const discard = (key: string) => transaction('jobs', 'readwrite', (s) => s.delete(key));
export function sameSale(params: Params, row: Row) {
  if (row.status !== params.p_status || row.version !== Number(params.p_version) + 1) return false;
  const requested = params.p_items as {
    product_id: string;
    qty: number;
    rate: number;
    unit: string;
    packet_ml: number | null;
  }[];
  const sold = row.delivery_items.filter((i) => i.actual_qty > 0);
  return (
    requested.length === sold.length &&
    requested.every((x) =>
      sold.some(
        (i) =>
          i.product_id === x.product_id &&
          i.actual_qty === x.qty &&
          i.rate_paise === x.rate &&
          i.unit === x.unit &&
          (i.packet_ml_at_delivery ?? null) === x.packet_ml,
      ),
    )
  );
}
export function outcome(
  job: Job,
  res: { data?: { row: Row; outcome: string } | null; error?: { code?: string; message: string } | null },
) {
  if (res.error) return res.error.code ? 'review' : 'failed';
  if (res.data?.row && sameSale(job.params, res.data.row)) return 'saved';
  return 'review';
}
export async function replay(scope: string, send: (params: Params) => Promise<any>, active: () => boolean) {
  let saved = 0;
  for (const j of await jobs(scope)) {
    if (!active() || !navigator.onLine) break;
    if (j.status !== 'waiting') continue;
    try {
      const response = await send({ ...j.params, p_source: 'offline' });
      const state = outcome(j, response);
      if (state === 'saved') {
        await discard(j.key);
        saved++;
      } else
        await transaction('jobs', 'readwrite', (s) =>
          s.put({ ...j, status: state, detail: response.error?.message }),
        );
    } catch {
      await transaction('jobs', 'readwrite', (s) => s.put({ ...j, status: 'failed' }));
      break;
    }
  }
  return saved;
}
export const retry = (job: Job) =>
  transaction('jobs', 'readwrite', (s) => s.put({ ...job, status: 'waiting', detail: undefined }));
