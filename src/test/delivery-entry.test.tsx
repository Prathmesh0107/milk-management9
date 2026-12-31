import { dayPlans, type DayPlan } from '../lib/dayPlans';
import { spokenChoice } from '../lib/spokenNames';
import { autoDelivery, type DirectoryEntry } from '../lib/autoDelivery';
import { it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '../lib/i18n';
import type { Row } from '../lib/deliveryRows';
import type { Product } from '../lib/delivery';
import Deliveries from '../pages/Deliveries';

const db = vi.hoisted(() => ({ from: vi.fn(), upsert: vi.fn(), rpc: vi.fn(), role: 'owner' }));
vi.mock('../lib/supabase', () => ({ supabase: db, todayIST: () => '2026-12-29' }));
vi.mock('../lib/auth', () => ({
  useAuth: () => ({ businessId: 'b', session: { user: { id: 'owner1' } }, role: db.role }),
}));

const milk: Product = {
  id: 'pk',
  name: 'Cow 500 ml',
  brand: 'Gokul',
  category: 'Cow',
  unit: 'packet',
  packet_ml: 500,
  active: true,
  price_paise: 3000,
  demo_batch_id: null,
};
const litre: Product = { ...milk, id: 'litre', name: 'Cow 1 L', packet_ml: 1000, price_paise: 5800 };
function stop(id: string, name: string, delivered = false): Row {
  return {
    id,
    customer_id: 'c' + id,
    status: delivered ? 'DELIVERED' : 'PENDING',
    worker_id: null,
    version: delivered ? 1 : 0,
    demo_batch_id: null,
    delivered_at: delivered ? '2026-12-29T01:00:00Z' : null,
    customers: {
      name,
      area: 'North',
      address: 'Flat ' + id,
      phone: '999990000' + id,
      whatsapp: '999990000' + id,
      active: true,
      paused_from: null,
      language: 'en',
      instructions: null,
    },
    delivery_items: [
      {
        id: 'i' + id,
        products: { name: milk.name },
        product_id: 'pk',
        unit: 'packet',
        planned_qty: 1,
        actual_qty: delivered ? 3 : 0,
        rate_paise: 2000,
        packet_ml_at_delivery: delivered ? 500 : null,
      },
    ],
    whatsapp_logs: delivered ? { id: 'w', status: 'SENT', message: 'Original' } : null,
  };
}
let rows: Row[], products: Product[];
let active: MockSpeech;
let regular: DayPlan[] = [];
let directory: DirectoryEntry[] = [];
class MockSpeech {
  lang = '';
  start() {
    active = this;
  }
  abort = vi.fn();
  onresult!: (e: unknown) => void;
  onerror!: (e: unknown) => void;
  onend!: () => void;
  say(text: string) {
    this.onresult({ results: [{ isFinal: true, 0: { transcript: text } }] });
  }
}
beforeEach(() => {
  regular = [];
  directory = [];
  db.role = 'owner';
  db.upsert.mockReset().mockResolvedValue({ error: null });
  db.rpc.mockReset().mockResolvedValue({ error: null });
  rows = [stop('1', 'Prathmesh Sapkal'), stop('2', 'Amit Patil', true)];
  products = [milk, litre];
  db.from.mockImplementation((table: string) => {
    const data =
      table === 'customers'
        ? directory
        : table === 'delivery_records'
          ? rows
          : table === 'products'
            ? products
            : table === 'customer_product_plans'
              ? [
                  ...regular,
                  ...rows.filter(r=>!regular.some(a=>a.customer_id===r.customer_id)).flatMap(r=>r.delivery_items.filter(i=>i.planned_qty).map(i=>({
                    customer_id:r.customer_id,product_id:i.product_id,daily_qty:i.planned_qty,price_paise:2500,
                    custom_price:r.customer_id==='c1', start_date:'2026-01-01',end_date:null
                  }))),
                ]
              : [];
    const query = {
      upsert: db.upsert,
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: async () => ({ data, error: null }),
    };
    return query;
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;
const click = (name: string) => fireEvent.click(button(name));
const start = async () => {
  render(<Deliveries />);
  await screen.findByText('Prathmesh Sapkal');
};
const type = (s: string) =>
  fireEvent.change(screen.getByLabelText('Spoken or typed command'), { target: { value: s } });

it('microphone -> size choice -> explicit review -> existing price-checked RPC once', async () => {
  vi.stubGlobal('webkitSpeechRecognition', MockSpeech);
  await start();
  click('Voice entry');
  click('Speak');
  expect(active.lang).toBe('en-IN');
  act(() => active.say('Prathmesh Sapkal'));
  act(() => active.say('two litres cow milk'));
  await waitFor(
    () => expect((screen.getByLabelText('Spoken or typed command') as HTMLInputElement).disabled).toBe(false),
    { timeout: 2000 },
  );
  expect(button('Review delivery').disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Milk product and size'), { target: { value: 'pk' } });
  expect(screen.getByText(/4 packets = 2 L/)).toBeTruthy();
  click('Review delivery');
  expect(db.rpc).not.toHaveBeenCalled();
  expect((screen.getByLabelText('Packets delivered') as HTMLInputElement).value).toBe('4');
  expect(screen.getByText('₹100.00', { selector: 'footer span' })).toBeTruthy();
  click('Confirm delivered');
  await screen.findByText('Delivery record saved.');
  expect(db.rpc).toHaveBeenCalledTimes(1);
  expect(db.rpc).toHaveBeenCalledWith(
    'save_delivery',
    expect.objectContaining({
      p_delivery: '1',
      p_version: 0,
      p_status: 'DELIVERED',
      p_items: [{ product_id: 'pk', qty: 4, unit: 'packet', packet_ml: 500, rate: 2500 }],
      p_message: expect.stringContaining('Prathmesh Sapkal'),
    }),
  );
});
it('does not overwrite completed stops and allows typed input without a speech engine', async () => {
  await start();
  click('Voice entry');
  expect(screen.getByText(/Speech is unavailable/)).toBeTruthy();
  type('Amit Patil 2 packets cow milk');
  expect(button('Review delivery').disabled).toBe(true);
  expect(screen.getByRole('alert').textContent).toMatch(/Edit/);
  expect(db.rpc).not.toHaveBeenCalled();
});
it('does not auto-pick one of two identical customer names', async () => {
  rows.push(stop('3', 'Prathmesh Sapkal'));
  products = [milk];
  render(<Deliveries />);
  await screen.findByText('Amit Patil');
  click('Voice entry');
  type('Prathmesh Sapkal 1 litre cow milk');
  expect(button('Review delivery').disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Customer'), { target: { value: '3/0' } });
  click('Review delivery');
  expect(within(screen.getByRole('dialog')).getByText(/Flat 3/)).toBeTruthy();
  expect(db.rpc).not.toHaveBeenCalled();
});
it('supports permission denial, abort and late speech events without saving', async () => {
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  await start();
  click('Voice entry');
  fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'mr-IN' } });
  click('Speak');
  expect(active.lang).toBe('mr-IN');
  act(() => active.onerror({ error: 'not-allowed' }));
  expect(screen.getByRole('alert').textContent).toMatch(/denied/);
  click('Speak');
  click('Close');
  expect(active.abort).toHaveBeenCalledTimes(1);
  act(() => active.say('Prathmesh Sapkal 2 L cow'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(db.rpc).not.toHaveBeenCalled();
});
it('shows totals for the whole day and reloads them after undo', async () => {
  await start();
  fireEvent.change(screen.getByPlaceholderText('Search customer'), { target: { value: 'prathmesh' } });
  const summary = within(screen.getByTestId('delivery-totals'));
  expect(summary.getByText('1.5 L')).toBeTruthy();
  expect(summary.getByText('₹60.00', { selector: 'div.tabular-nums' })).toBeTruthy();
  fireEvent.change(screen.getByPlaceholderText('Search customer'), { target: { value: '' } });
  click('Undo');
  expect(screen.getByText(/WhatsApp message may/)).toBeTruthy();
  expect(db.rpc).not.toHaveBeenCalled();
  rows = [rows[0], stop('2', 'Amit Patil')];
  click('Return to pending');
  await screen.findByText('0 L');
  expect(db.rpc).toHaveBeenCalledWith('correct_delivery', { p_source: '2', p_version: 1 });
});
it('moves both records atomically with a recipient quote, including server rejection', async () => {
  await start();
  click('Move to another customer');
  expect(button('Confirm move').disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Correct customer'), { target: { value: '1/0' } });
  expect(screen.getByText('₹75.00')).toBeTruthy();
  db.rpc.mockResolvedValueOnce({ error: { message: 'BILLED' } });
  click('Confirm move');
  await screen.findByText(/already billed/);
  expect(db.rpc).toHaveBeenCalledTimes(1);
  expect(db.rpc).toHaveBeenCalledWith('correct_delivery', {
    p_source: '2',
    p_version: 1,
    p_target: '1',
    p_target_version: 0,
    p_rates: { pk: 2500 },
    p_message: expect.stringContaining('Prathmesh Sapkal'),
  });
});
it('corrects quantity at the old rate and prevents stale form edits', async () => {
  await start();
  click('Edit');
  fireEvent.change(screen.getByLabelText('Packets delivered'), { target: { value: '2' } });
  expect(screen.getByText('₹40.00', { selector: 'footer span' })).toBeTruthy();
  rows = [rows[0], { ...rows[1], version: 2 }];
  fireEvent.focus(window);
  await waitFor(() => expect(button('Save changes').disabled).toBe(true));
  expect(screen.getByRole('alert').textContent).toMatch(/changed/);
  expect(db.rpc).not.toHaveBeenCalled();
});
it('worker cannot see day sales or edit a different route', async () => {
  db.role = 'worker';
  rows[1].worker_id = 'other';
  await start();
  expect(screen.queryByText('Sales value')).toBeNull();
  expect(screen.queryByText('Undo')).toBeNull();
});
it('requires a new review when a packet changes size during confirmation', async () => {
  await start();
  click('Deliver');
  products = [{ ...milk, packet_ml: 1000 }, litre];
  fireEvent.focus(window);
  await waitFor(() => expect(button('Confirm delivered').disabled).toBe(true));
  expect(screen.getByRole('alert').textContent).toMatch(/size changed/);
  expect(db.rpc).not.toHaveBeenCalled();
});
it('does not offer a different milk type to satisfy an incompatible size', async () => {
  products = [milk, { ...litre, name: 'Buffalo 250 ml', category: 'Buffalo', packet_ml: 250 }];
  await start();
  click('Voice entry');
  type('Prathmesh Sapkal 250 ml cow milk');
  expect(screen.getByRole('alert').textContent).toMatch(/No exact size/);
  expect(button('Review delivery').disabled).toBe(true);
});
it('moves a single 2 L voice order into an editable loose milk form with an exact ml payload', async () => {
  vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
  products = [{ ...milk, id: 'loose', unit: 'ml', price_paise: 6600, name: 'Cow Milk', packet_ml: null }];
  await start();
  click('Voice entry');
  type('Prathmesh Sapkal 2 litres cow milk');
  click('Review delivery');
  expect(screen.getByText('₹132.00', { selector: 'footer span' })).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Litres delivered'), { target: { value: '1.5' } });
  click('Confirm delivered');
  await screen.findByText('Delivery record saved.');
  expect(db.rpc.mock.calls[0][1].p_items).toEqual([
    { product_id: 'loose', qty: 1500, rate: 6600, unit: 'ml', packet_ml: null },
  ]);
});

const autoMilk = { ...milk, brand: null, name: 'hutatma', category: null, price_paise: 4100, id: 'h' };
const autoCmd = 'Prathmesh Sapkal 2 liter milk Hutatma';
const phrase = (text: string) => ({ isFinal: true, 0: { transcript: text, confidence: 0.98 } });
async function autoStart() {
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  products = [autoMilk];
  await start();
  click('Start auto-save');
}
it('saves two hands-free orders after one tap, deduplicates cumulative results and allows instant undo', async () => {
  rows.push(stop('3', 'Gaurav Patil'));
  db.rpc.mockImplementation(async (rpc, params) => {
    rows = rows.map((r) => (r.id === params.p_delivery ? { ...r, status: 'DELIVERED', version: 1 } : r));
    return { data: 1, error: null };
  });
  await autoStart();
  const first = phrase(autoCmd),
    second = phrase('Gaurav Patil two packets Hutatma');
  act(() => active.onresult({ results: [first], resultIndex: 0 }));
  act(() => active.onresult({ results: [first, second], resultIndex: 1 }));
  await waitFor(() => expect(db.rpc).toHaveBeenCalledTimes(2));
  expect(db.rpc.mock.calls[0][1]).toMatchObject({
    p_delivery: '1',
    p_items: [{ product_id: 'h', qty: 4, rate: 4100, unit: 'packet', packet_ml: 500 }],
  });
  expect(db.rpc.mock.calls[1][1]).toMatchObject({
    p_delivery: '3',
    p_items: [{ product_id: 'h', qty: 2, rate: 4100 }],
  });
  await screen.findByText('Mic on · 2 saved');
  expect(screen.queryByRole('dialog')).toBeNull();
  act(() => active.onresult({ results: [first, second, first], resultIndex: 2 }));
  await screen.findByText(/already delivered to Prathmesh Sapkal/);
  expect(db.rpc).toHaveBeenCalledTimes(2);
  click('Undo last & stop');
  await waitFor(() =>
    expect(db.rpc).toHaveBeenLastCalledWith('correct_delivery', { p_source: '3', p_version: 1 }),
  );
  expect(active.abort).toHaveBeenCalled();
});
it('does not auto-save a shared first name, accepts a spoken full name instead', async () => {
  rows.push(stop('3', 'Prathmesh More', true));
  await autoStart();
  act(() => active.say('Prathmesh 2 L Hutatma'));
  expect(db.rpc).not.toHaveBeenCalled();
  expect(await screen.findByText(/full customer name/)).toBeTruthy();
  act(() =>
    active.onresult({
      resultIndex: 1,
      results: [phrase('Prathmesh 2 L Hutatma'), phrase('Prathmesh Sapkal 2 L Hutatma')],
    }),
  );
  await waitFor(() => expect(db.rpc).toHaveBeenCalledTimes(1));
});
it('ignores ambiguous products, low-confidence, interim, incorrect sizes and late results after stop', async () => {
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  products = [milk, litre, autoMilk];
  // Two planned sizes leave the cow milk command ambiguous.
  rows[0].delivery_items.push({ ...rows[0].delivery_items[0], id: 'second-size', product_id: litre.id });
  await start();
  click('Start auto-save');
  act(() =>
    active.onresult({
      results: [
        phrase('Prathmesh 2 L cow milk'),
        phrase('Prathmesh 250 ml hutatma'),
        { isFinal: true, 0: { transcript: autoCmd, confidence: 0.2 } },
        { ...phrase(autoCmd), isFinal: false },
      ],
    }),
  );
  click('Stop mic');
  act(() => active.say(autoCmd));
  expect(db.rpc).not.toHaveBeenCalled();
});
it('keeps listening after a rejected price and discards queued speech', async () => {
  db.rpc.mockResolvedValue({ error: { message: 'PRICE_CHANGED' } });
  rows.push(stop('3', 'Gaurav Patil'));
  await autoStart();
  act(() => active.onresult({ results: [phrase(autoCmd), phrase('Gaurav Patil 2 packets hutatma')] }));
  await screen.findByText(/Mic still on/);
  expect(active.abort).not.toHaveBeenCalled();
  expect(db.rpc).toHaveBeenCalledTimes(1);
});

const marathiOrder = 'योगेश राऊत दोन लिटर मिल्क हुतात्मा';
it('auto-saves a Marathi transcript against the English customer and brand without review', async () => {
  rows.push(stop('3', 'Yogesh Raut'));
  db.rpc.mockImplementationOnce(async (_rpc, params) => {
    rows = rows.map((r) =>
      r.id === params.p_delivery ? { ...r, status: 'DELIVERED', version: r.version + 1 } : r,
    );
    return { data: 1, error: null };
  });
  await autoStart();
  act(() => active.say(marathiOrder));
  await screen.findByText('Mic on · 1 saved');
  expect(screen.getByText(/Yogesh Raut · hutatma · 4 packets · ₹164.00/)).toBeTruthy();
  expect(db.rpc).toHaveBeenCalledTimes(1);
  expect(db.rpc).toHaveBeenCalledWith(
    'save_delivery',
    expect.objectContaining({
      p_delivery: '3',
      p_status: 'DELIVERED',
      p_items: [{ product_id: 'h', qty: 4, rate: 4100, unit: 'packet', packet_ml: 500 }],
    }),
  );
  expect(screen.queryByRole('dialog')).toBeNull();
});
it('blocks duplicates across Devanagari and Latin customer names even if one is delivered', async () => {
  rows.push(stop('3', 'Yogesh Raut'), stop('4', 'योगेश राऊत', true));
  await autoStart();
  act(() => active.say(marathiOrder));
  await screen.findByText(/Multiple matches/);
  expect(db.rpc).not.toHaveBeenCalled();
});
it('reports a missing customer separately from duplicate names and never picks a similar surname', async () => {
  rows.push(stop('3', 'Yogesh Rane'));
  await autoStart();
  act(() => active.say(marathiOrder));
  await screen.findByText(/If this is correct, say “Yogesh Rane 2 litres/);
  expect(db.rpc).not.toHaveBeenCalled();
});
it('stops when English and Marathi product names both match', async () => {
  rows.push(stop('3', 'Yogesh Raut'));
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  products = [autoMilk, { ...autoMilk, id: 'second', name: 'हुतात्मा' }];
  await start();
  click('Start auto-save');
  act(() => active.say(marathiOrder));
  await screen.findByText(/Check the brand/);
  expect(db.rpc).not.toHaveBeenCalled();
});

it('joins fragments across a microphone restart and saves one mixed order', async () => {
  rows.push(stop('3', 'Yogesh Raut'));
  await autoStart();
  const old = active;
  act(() => {
    old.say('योगेश');
    old.say('Raut को');
    old.onend();
  });
  await waitFor(() => expect(active).not.toBe(old));
  act(() => {
    active.say('do litre');
    active.onresult({ results: [{ ...phrase('milk हुतात्मा'), isFinal: false }] });
  });
  expect(screen.getByText(/योगेश Raut को do litre milk हुतात्मा/)).toBeTruthy();
  expect(db.rpc).not.toHaveBeenCalled();
  act(() => active.say('milk हुतात्मा'));
  await waitFor(() => expect(db.rpc).toHaveBeenCalledTimes(1));
  expect(db.rpc.mock.calls[0][1]).toMatchObject({ p_delivery: '3', p_items: [{ qty: 4, rate: 4100 }] });
});

it.each([
  ['Sheetal Sawant', 'शितल सावंत दोन लिटर दूध काऊ'],
  ['Yogesh Raut', 'Yogesh Rawat 2 litre milk'],
])(
  'uses the one planned product for %s with the spoken quantity',
  async (name, text) => {
    rows.push(stop('3', name));
    vi.stubGlobal('SpeechRecognition', MockSpeech);
    await start();
    click('Start auto-save');
    act(() => active.say(text));
    await waitFor(() => expect(db.rpc).toHaveBeenCalledTimes(1), { timeout: 4800 });
    expect(db.rpc.mock.calls[0][1]).toMatchObject({
      p_delivery: '3',
      p_items: [{ product_id: 'pk', qty: 4, rate: 3000 }],
    });
  },
  6500,
);
it('blocks a Raut / Rawat collision even with a completed stop', async () => {
  rows.push(stop('3', 'Yogesh Raut'), stop('4', 'Yogesh Rawat', true));
  await autoStart();
  act(() => active.say('Yogesh Rawat 2 litre Hutatma'));
  await screen.findByText(/Multiple matches/);
  expect(db.rpc).not.toHaveBeenCalled();
});
it('never invents a product for a bare quantity, unknown brand, inactive plan or multiple plans', () => {
  const row = stop('3', 'Yogesh Raut');
  const run = (text: string) =>
    autoDelivery('Yogesh Rawat 2 litre ' + text, {
      rows: [row],
      products,
      plans: [],
      date: '2026-12-29',
      canEdit: () => true,
    });
  expect(run('')).toMatchObject({ qty: 4 });
  expect(run('unknown milk')).toBe('product');
  products = [litre];
  expect(run('milk')).toBe('brand');
  products = [milk, litre];
  row.delivery_items.push({ ...row.delivery_items[0], product_id: 'litre' });
  expect(run('milk')).toBe('manyPlans');
  expect(run('दूध काऊ')).toBe('multiple');
});

it.each([
  'mashi ch dudh',
  'bufflow milk',
  'mhashich dudh',
  'म्हशीचं दूध',
  'म्हशीचे दुध',
  'माशी च दूध',
  'भैंस का दूध',
  'बफेलो मिल्क',
  'buffalo milk',
])('matches %s only to buffalo even with cow milk scheduled', (phrase) => {
  const row = stop('3', 'Yogesh Raut');
  const buffalo = { ...milk, id: 'bf', category: 'Buffalo', name: 'Buffalo milk 500 ml' };
  const run = () =>
    autoDelivery('Yogesh Raut 2 litre ' + phrase, {
      rows: [row],
      products,
      plans: [],
      date: '2026-12-29',
      canEdit: () => true,
    });
  expect(run()).toBe('product');
  products.push(buffalo);
  expect(run()).toMatchObject({ params: { p_delivery: '3', p_items: [{ product_id: 'bf', qty: 4 }] } });
});

it('saves two planned stops without repeating brand, using a misspelled full name and a one-day override', async () => {
  rows[0].delivery_items[0].planned_qty = 2;
  const other = stop('3', 'Sheetal Sawant');
  other.delivery_items[0].planned_qty = 2;
  rows.push(other);
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  await start();
  click('Start auto-save');
  act(() => active.onresult({ results: [phrase('Prathmesh Sapkl delivered'), phrase('शितल सावंत तीन पॅकेट')] }));
  await waitFor(() => expect(db.rpc).toHaveBeenCalledTimes(2), { timeout: 2200 });
  expect(db.rpc.mock.calls[0][1]).toMatchObject({
    p_delivery: '1',
    p_items: [{ qty: 2, rate: 2500, product_id: 'pk' }],
  });
  expect(db.rpc.mock.calls[1][1]).toMatchObject({ p_delivery: '3', p_items: [{ qty: 3, product_id: 'pk' }] });
  expect(other.delivery_items[0].planned_qty).toBe(2);
});
it('matches a single daily plan only and blocks ambiguous names or quantities', () => {
  const row = stop('3', 'Yogesh Raut');
  row.delivery_items[0].planned_qty = 2;
  const run = (text: string) =>
    autoDelivery(text, { rows: [row, ...rows], products, plans: [], date: '2026-12-29', canEdit: () => true });
  for (const s of [
    'Yogesh Raut delivered',
    'योगेश राऊत दिलं',
    'योगेश राऊत दूध दिलं',
    'Yogesh Raut de diya',
    'Yogesh Raut 1 litre',
  ])
    expect(run(s)).toMatchObject({ qty: 2 });
  expect(run('Yogesh Raut तीन पॅकेट')).toMatchObject({ qty: 3 });
  expect(run('Yogesh Raut three packets delivered')).toMatchObject({ qty: 3 });
  for (const s of [
    'Yogesh',
    'Yogesh Raut not delivered',
    'Yogesh Raut cancel delivered',
    'Yogesh Raut 2 packets 3 packets',
    'Yogesh Raut नाही दिलं',
    'Yogesh Raut 3.5 packets',
  ])
    expect(typeof run(s)).toBe('string');
  rows.push(stop('4', 'Yogesh Raut', true));
  expect(run('Yogesh Raut delivered')).toBe('name');
  rows.pop(); // Test plan ambiguity separately from the duplicate customer.
  row.delivery_items.push({ ...row.delivery_items[0], product_id: litre.id });
  expect(run('Yogesh Raut delivered')).toBe('manyPlans');
  expect(run('Yogesh Raut 3 packets')).toBe('manyPlans');
  row.delivery_items = [];
  expect(run('Yogesh Raut delivered')).toBe('brand');
});

it('ranks misspelled full names across scripts without guessing between close neighbours', () => {
  const yogesh = stop('3', 'Yogesh Raut');
  rows.push(yogesh);
  const run = (text: string) =>
    autoDelivery(text + ' delivered', { rows, products, plans: [], date: '2026-12-29', canEdit: () => true });
  for (const full of ['Yogseh Raut', 'Yogesh Rout', 'योगेश रौत', 'Yogsh राऊत', 'Yogesh Rawat']) {
    expect(run(full), full).toMatchObject({ params: { p_delivery: '3' } });
  }
  for (const partial of ['Yogesh', 'Yogi', 'Raut', 'Yogesh Rane', 'Mahesh Raut', 'Yogesh A Raut', 'Raut Yogesh']) {
    expect(typeof run(partial), partial).toBe('string');
  }
  rows.push(stop('4', 'Yogesh Rait', true));
  expect(run('Yogesh Rout')).toBe('name');
  expect(run('Yogesh Rait')).toBe('already');
  expect(run('Yogesh Raut')).toMatchObject({ params: { p_delivery: '3' } });
});
it('shows the closest full names on a tie and does not submit a delivery', async () => {
  rows.push(stop('3', 'Yogesh Raut'), stop('4', 'Yogesh Rait'));
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  await start();
  click('Start auto-save');
  act(() => active.say('Yogesh Rout delivered'));
  await screen.findByText(/Closest names/);
  expect(screen.getByText(/Closest names/).textContent).toContain('Yogesh Raut / Yogesh Rait');
  expect(db.rpc).not.toHaveBeenCalled();
});

it('matches short new names dynamically and checks unscheduled customers before billing', () => {
  const directory = [{ id: 'c3', name: 'Riya Rana' }];
  const run = (command: string) =>
    autoDelivery(command, { rows, products, directory, plans: [], date: '2026-12-29', canEdit: () => true });
  expect(run('Ria Rana delivered')).toBe('unscheduled');
  rows.push(stop('3', 'Riya Rana'));
  for (const s of ['Ria Rana', 'Reeya Rana', 'Riya Rna', 'रिया राणा', 'रिया राना', 'Riya Ranna', 'Riya Raan']) {
    expect(run(s + ' तीन पॅकेट'), s).toMatchObject({ params: { p_delivery: '3', p_items: [{ qty: 3 }] } });
  }
  directory.push({ id: 'c4', name: 'Rina Rana' });
  expect(run('Rina Rana delivered')).toBe('unscheduled');
  expect(run('Ria Rana delivered')).toBe('name');
  expect(run('Riya Rana delivered')).toMatchObject({ params: { p_delivery: '3' } });
  expect(run('Prathmesh Sapkl delivered')).toMatchObject({ params: { p_delivery: '1' } });
});
it('picks up a new full name while the microphone stays on after refresh', async () => {
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  await start();
  click('Start auto-save');
  const mic = active;
  rows = [...rows, stop('42', 'Neha Deshmukh')];
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
  await screen.findByText('Neha Deshmukh');
  act(() => mic.say('Neha Deshmuk delivered'));
  await waitFor(() => expect(db.rpc).toHaveBeenCalledTimes(1));
  expect(db.rpc.mock.calls[0][1].p_delivery).toBe('42');
});

it('recovers the three field transcripts without changing customers or stopping the mic', async () => {
  const anita = stop('3', 'Anita More'),
    asha = stop('4', 'Asha Waghmare');
  anita.delivery_items[0].planned_qty = 2;
  rows.push(anita, asha);
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  await start();
  click('Start auto-save');
  const mic = active;
  act(() => mic.say('Amit More delivered'));
  await screen.findByText(/If this is correct, say “Anita More delivered”/);
  expect(db.rpc).not.toHaveBeenCalled();
  act(() => mic.say('Anita Mora delivery'));
  await screen.findByText(/Did you mean Anita More/);
  expect(db.rpc).not.toHaveBeenCalled();
  act(()=>mic.say('हो'));
  await screen.findByText('Mic on · 1 saved');
  expect(db.rpc.mock.calls[0][1]).toMatchObject({ p_delivery: '3', p_items: [{ qty: 2 }] });
  act(() => mic.say('Pasha Waghmare two litres in the world'));
  await screen.findByText(/If this is correct, say “Asha Waghmare 2 litres”/);
  expect(db.rpc).toHaveBeenCalledTimes(1);
  act(() => mic.say('Asha Waghmare 2 litres'));
  await screen.findByText('Mic on · 2 saved', {}, { timeout: 2000 });
  expect(db.rpc.mock.calls[1][1]).toMatchObject({ p_delivery: '4', p_items: [{ qty: 4 }] });
  expect(active).toBe(mic);
  expect(mic.abort).not.toHaveBeenCalled();
}, 7000);
it('keeps a failed ending separate from a fresh full command', async () => {
  rows.push(stop('3', 'Anita More'));
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  await start();
  click('Start auto-save');
  act(() => {
    active.say('Asha Waghmare something');
    active.say('Anita More delivred');
  });
  await screen.findByText('Mic on · 1 saved');
  expect(db.rpc).toHaveBeenCalledTimes(1);
  expect(db.rpc.mock.calls[0][1].p_delivery).toBe('3');
});
it('never drops unknown brands or treats a negative order as delivered', () => {
  rows.push(stop('3', 'Anita More'));
  const run = (s: string) =>
    autoDelivery(s, { rows, products, plans: [], date: '2026-12-29', canEdit: () => true });
  for (const ending of ['delivery', 'deliver', 'delivred', 'delivry', 'डिलिव्हरी', 'डिलिवरी', 'डिलिव्हर'])
    expect(run('Anita More ' + ending)).toMatchObject({ params: { p_delivery: '3' } });
  expect(run('Anita More 3 packets delivery')).toMatchObject({ qty: 3 });
  for (const ending of [
    'not delivered',
    'never deliver',
    'cancel delivery',
    'delivery नाही',
    'two litres in the world',
    '2 packets unknown brand',
    'no delivery',
    'नको डिलिव्हरी',
  ])
    expect(typeof run('Anita More ' + ending)).toBe('string');
  rows.push(stop('4', 'Amit More'));
  expect(run('Amit More delivered')).toMatchObject({ params: { p_delivery: '4' } });
});

it('saves one-word registered names and full names, including fragmented delivery actions on one mic', async () => {
  rows.push(stop('3', 'Prathamesh'), stop('4', 'Nitin Jagtap'), stop('5', 'Chauhan'));
  for (const r of rows) r.delivery_items[0].planned_qty = 2;
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  await start();
  click('Start auto-save');
  const mic = active;
  act(() => {
    mic.say('Prathamesh milk delivered');
    mic.say('Nitin Jagtap');
    mic.say('milk');
    mic.say('delivered');
    mic.say('Chauhan deliver');
  });
  await waitFor(() => expect(db.rpc).toHaveBeenCalledTimes(3), { timeout: 2500 });
  expect(db.rpc.mock.calls.map(([, p]) => [p.p_delivery, p.p_items[0].qty])).toEqual([
    ['3', 2],
    ['4', 2],
    ['5', 2],
  ]);
  expect(active).toBe(mic);
});
it('suggests a surname match and requires the rest of the name when registered with a first name', async () => {
  rows.push(stop('3', 'Smita Chauhan'));
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  await start();
  click('Start auto-save');
  act(() => active.say('Chauhan deliver'));
  await screen.findByText(/say “Smita Chauhan delivered”/);
  expect(db.rpc).not.toHaveBeenCalled();
  act(() => active.say('Smita Chauhan milk delivery done'));
  await screen.findByText('Mic on · 1 saved');
  expect(db.rpc.mock.calls[0][1].p_delivery).toBe('3');
});
it('allows one typo on a complete one-word registration but blocks collisions and partial names', () => {
  const people = [stop('7', 'Prathmesh')];
  const run = (s: string) =>
    autoDelivery(s, { rows: people, products, plans: [], date: '2026-12-29', canEdit: () => true });
  expect(run('Prathamesh milk delivered')).toMatchObject({ params: { p_delivery: '7' } });
  people.push(stop('8', 'Prathmesh Sapkal'));
  expect(typeof run('Prathamesh milk delivered')).toBe('string');
  expect(typeof run('Sapkal deliver')).toBe('string');
});

const regularPlan = (customer_id: string, product_id = 'pk'): DayPlan => ({
  customer_id,
  product_id,
  daily_qty: 2,
  price_paise: 9999,
  custom_price: false,
  start_date: '2026-01-01',
  end_date: null,
});
it('uses ordinary effective plans for pending stops without rewriting deliveries or mixing demo data', () => {
  const old = { ...milk, active: false, id: 'loose', unit: 'ml' as const, packet_ml: null };
  const original = stop('3', 'Manoj Kale');
  original.delivery_items = [];
  const mixed = dayPlans(
    [original, rows[1]],
    [old, milk],
    [regularPlan('c3', 'loose'), regularPlan('c3'), regularPlan('c2')],
  );
  expect(mixed.rows[0].delivery_items).toMatchObject([{ product_id: 'pk', planned_qty: 2, rate_paise: 3000 }]);
  expect(original.delivery_items).toEqual([]);
  expect(mixed.rows[1]).toBe(rows[1]);
  expect(dayPlans([original], [old], [regularPlan('c3', 'loose')]).rows[0].planProblem).toBe('inactive');
  expect(
    dayPlans([original], [{ ...milk, demo_batch_id: 'different' }], [regularPlan('c3')]).rows[0].planProblem,
  ).toBe('mismatch');
});
it('runs mixed voice commands on non-special plans and refuses a contradictory type', () => {
  const stops = [
    'Anita More',
    'Asha Waghmare',
    'Manoj Kale',
    'Prakash Bansode',
    'Sanket',
    'Pooja Chavan',
    'Dev Desai',
  ].map((n, i) => ({ ...stop(String(i + 3), n), delivery_items: [] }));
  const plans = stops.map((r) => regularPlan(r.customer_id));
  const ctx = { ...dayPlans(stops, [milk], plans), plans, date: '2026-12-29', canEdit: () => true };
  for (const [text, id, qty] of [
    ['अनिता मोरे डिलिव्हरी', '3', 2],
    ['आशा वाघमारे दोन लिटर देऊन डिलिव्हर', '4', 4],
    ['अशा वाघमारे दोन लिटर दूध दिले', '4', 4],
    ['[ मनोज काळे दूध डिलिव्हर ]', '5', 2],
    ['Prakash Bansode delivered', '6', 2],
    ['Sanket milk deal dealer delivered', '7', 2],
    ['पूजा चव्हाण डिलिव्हर', '8', 2],
    ['Dev Desai cow milk delivered', '9', 2],
    ['Dev Desai milk dealer delivered', '9', 2],
    ['Dev Desai 2 litre देऊन डिलिव्हर', '9', 4],
  ] as const)
    expect(autoDelivery(text, ctx), text).toMatchObject({
      params: { p_delivery: id, p_items: [{ qty, rate: 3000 }] },
    });
  expect(autoDelivery('Dev Desai buffalo milk delivered', ctx)).toBe('product');
  expect(typeof autoDelivery('Dev Desai milk dealer', ctx)).toBe('string');
});
it('refreshes a stale register before resolving a pending customer and suppresses identical repeats', async () => {
  directory = [{ id: 'c3', name: 'Rani Kadam' }];
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  await start();
  click('Start auto-save');
  rows = [...rows, { ...stop('3', 'Rani Kadam'), delivery_items: [] }];
  regular = [regularPlan('c3')];
  act(() => active.say('Rani Kadam delivered'));
  await screen.findByText('Mic on · 1 saved');
  expect(db.rpc.mock.calls[0][1]).toMatchObject({ p_delivery: '3', p_items: [{ qty: 2 }] });
  act(() => active.say('Rani Kadam delivered'));
  await screen.findByText(/already delivered to Rani Kadam/);
  expect(db.rpc).toHaveBeenCalledTimes(1);
});
it('accepts a moderately scored final exact full-name plan and distinguishes a previous delivery', async () => {
  rows.push(stop('3', 'Anita More'));
  regular = [regularPlan('c3')];
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  await start();
  click('Start auto-save');
  act(() =>
    active.onresult({ results: [{ isFinal: true, 0: { transcript: 'अनिता मोरे डिलिव्हरी', confidence: 0.61 } }] }),
  );
  await screen.findByText('Mic on · 1 saved');
  act(() => active.say('Anita More cow milk delivered'));
  await screen.findByText(/already delivered to Anita More/);
  act(() => active.say('Amit Patil delivered'));
  await screen.findByText(/already delivered to Amit Patil/);
  expect(db.rpc).toHaveBeenCalledTimes(1);
});
it('restarts after a temporary speech network failure, stops on denied permission', async () => {
  await autoStart();
  const old = active;
  act(() => old.onerror({ error: 'network' }));
  await waitFor(() => expect(active).not.toBe(old));
  act(() => active.onerror({ error: 'not-allowed' }));
  expect(button('Start auto-save')).toBeTruthy();
  expect(db.rpc).not.toHaveBeenCalled();
});
it('accepts an immediate retry of an unfinished command without losing a split full name', async () => {
  rows.push(stop('3', 'Sanket'), stop('4', 'More'), stop('5', 'Anita More'));
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  await start();
  click('Start auto-save');
  act(() => {
    active.say('Sanket milk deal dealer');
    active.say('Sanket milk delivered');
  });
  await screen.findByText('Mic on · 1 saved');
  act(() => {
    active.say('Anita');
    active.say('More delivered');
  });
  await screen.findByText('Mic on · 2 saved');
  act(() => active.say('Anita More'));
  await screen.findByText(/already delivered to Anita More/);
  expect(db.rpc.mock.calls.map(([, p]) => p.p_delivery)).toEqual(['3', '5']);
});
it('recognizes a concurrent manual delivery after the version check fails and never resubmits', async () => {
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  await start();
  click('Start auto-save');
  db.rpc.mockImplementationOnce(async () => {
    rows = [stop('1', 'Prathmesh Sapkal', true), rows[1]];
    return { error: { message: 'STALE' } };
  });
  act(() => active.say('Prathmesh Sapkal delivered'));
  await screen.findByText(/already delivered to Prathmesh Sapkal/);
  expect(screen.getByText('Mic on · 0 saved')).toBeTruthy();
  expect(db.rpc).toHaveBeenCalledTimes(1);
});
it('matches arbitrary new full names across joined words, punctuation and both scripts', () => {
  const names = [
    ['Dnyaneshwar Jadhav', 'ज्ञानेश्वर जाधव'],
    ['Shweta Gaikwad', 'श्वेता गायकवाड'],
    ['Omkar Chavan', 'ओंकार चव्हाण'],
    ['अभिषेक चौगुले', 'Abhishek Chougule'],
    ['Aarav-Desai', 'Aarav Desai'],
    ['Sana Sheikh', 'Sanasheikh'],
    ['Seema Deshmukh', 'Seema Desh Mukh'],
    ['Harsh Raj Mane', 'Harsh Rajmane'],
    ['Apoorva Shinde', 'अपूर्वा Shinde'],
    ['Rutuja Khot', 'ऋतुजा खोत'],
    ['Nilesh Pratap Jadhav', 'निलेश प्रताप जाधव'],
  ];
  const pool = names.map(([name], i) => stop(String(i + 50), name));
  const run = (s: string) =>
    autoDelivery(s + ' डिलिव्हरी', { rows: pool, products, plans: [], date: '2026-12-29', canEdit: () => true });
  names.forEach(([, heard], i) => expect(run(heard), heard).toMatchObject({ row: { id: String(i + 50) } }));
  expect(typeof run('Harsh Mane')).toBe('string');
  pool.push(stop('100', 'Sanasheikh'));
  expect(run('Sanasheikh')).toBe('name');
});
it('refreshes fuzzy matches so a new similar customer wins over a stale nearby name', async () => {
  rows.push(stop('3', 'Rina Jadhav'));
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  await start();
  click('Start auto-save');
  rows = [...rows, stop('4', 'Riya Jadhav')];
  act(() => active.say('Riya Jadhav delivered'));
  await screen.findByText('Mic on · 1 saved');
  expect(db.rpc.mock.calls[0][1].p_delivery).toBe('4');
});
it('picks up a plan added after signup even if the route started empty', async () => {
  rows = [];
  directory = [{ id: 'c6', name: 'Vaishali Patil', active: true, assigned_worker: 'w', demo_batch_id: null }];
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  render(<Deliveries />);
  await screen.findByText('Start auto-save');
  click('Start auto-save');
  act(() => active.say('Vaishali Patil delivered'));
  await screen.findByText(/Found Vaishali Patil. Add a daily plan/);
  expect(db.upsert).not.toHaveBeenCalled();
  expect(db.rpc).not.toHaveBeenCalled();
  regular = [regularPlan('c6')];
  db.rpc.mockImplementationOnce(async () => {
    rows = [{ ...stop('6', 'Vaishali Patil'), worker_id: 'w', delivery_items: [] }];
    return { data:{created:1},error: null };
  });
  act(() => active.say('वैशाली पाटील दिले'));
  await screen.findByText('Mic on · 1 saved');
  expect(db.rpc).toHaveBeenCalledWith('generate_route',{p_customer:'c6',p_business:'b',p_date:'2026-12-29'});
  expect(db.rpc.mock.calls[1][1]).toMatchObject({ p_delivery: '6', p_items: [{ qty: 2 }] });
});
it('identifies disabled and paused registrations without generating a stop', async () => {
  directory = [
    { id: 'c3', name: 'Amit Patil', active: false },
    { id: 'c4', name: 'Ganesh Salunkhe', active: true, paused_from: '2026-12-06' },
  ];
  rows = [rows[0]];
  regular = [regularPlan('c3'), regularPlan('c4')];
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  await start();
  click('Start auto-save');
  act(() => active.say('Amit Patil delivered'));
  await screen.findByText(/Amit Patil is inactive/);
  act(() => active.say('Ganesh Salunkhe delivered'));
  await screen.findByText(/paused for Ganesh Salunkhe/);
  expect(db.upsert).not.toHaveBeenCalled();
  expect(db.rpc).not.toHaveBeenCalled();
});
it('uses final alternatives cautiously, keeping conflicting names, quantities and negatives out of auto-save', async () => {
  rows.push(stop('3', 'Raj Bhosale'), stop('4', 'Tejas Phadke'));
  const context = { rows, products };
  const choice = (...phrases: string[]) =>
    spokenChoice(
      phrases.map((transcript) => ({ transcript, confidence: 0.8 })),
      context,
    )?.transcript;
  expect(choice('Roj Bhosale delivered', 'Raj Bhosale delivered')).toBe('Raj Bhosale delivered');
  expect(choice('Raj Bhosale not delivered', 'Raj Bhosale delivered')).toBe('Raj Bhosale not delivered');
  expect(choice('Raj Bhosale 2 packets', 'Raj Bhosale 3 packets')).toBeUndefined();
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  await start();
  click('Start auto-save');
  const speak = (a: string, b: string) =>
    act(() =>
      active.onresult({
        results: [
          {
            isFinal: true,
            length: 2,
            0: { transcript: a, confidence: 0.9 },
            1: { transcript: b, confidence: 0.82 },
          },
        ],
      }),
    );
  speak('Raj Bhosale delivered', 'Tejas Phadke delivered');
  await screen.findByText(/conflicting orders/);
  expect(db.rpc).not.toHaveBeenCalled();
  speak('Roj Bhosale delivered', 'Raj Bhosale delivered');
  await screen.findByText('Mic on · 1 saved');
  expect(db.rpc.mock.calls[0][1].p_delivery).toBe('3');
});
it('checks the register before interpreting a surname as a product', () => {
  const list = [stop('9', 'Maya Gokul')];
  const run = () =>
    autoDelivery('Maya Gokul delivered', {
      rows: list,
      products,
      plans: [],
      date: '2026-12-29',
      canEdit: () => true,
    });
  expect(run()).toMatchObject({ row: { id: '9' } });
  list.push(stop('10', 'Maya'));
  expect(typeof run()).toBe('string');
});
it('keeps two nearby registrations ambiguous when a browser alternative picks just one', () => {
  const first = { transcript: 'Roj Mane delivered', confidence: 0.9 };
  expect(
    spokenChoice([first, { transcript: 'Raj Mane delivered', confidence: 0.8 }], {
      rows: [stop('3', 'Raj Mane'), stop('4', 'Tej Mane')],
      products,
    }),
  ).toEqual(first);
});

it('previews on the same microphone without creating stops, sending orders or changing plan defaults', async () => {
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  rows[0].delivery_items[0].planned_qty = 3;
  directory = [{ id: 'c6', name: 'Reema Kadam', active: true, assigned_worker: null, demo_batch_id: null }];
  regular = [regularPlan('c6')];
  await start();
  click('Test mic');
  const mic = active;
  const queries = db.from.mock.calls.length;
  act(() => mic.say('Prathmesh Sapkal too packets delivered'));
  await screen.findByText('Test mode · 1 matched', {}, { timeout: 1800 });
  expect(screen.getByText(/Prathmesh Sapkal · Cow 500 ml · 2 packets · ₹50.00/)).toBeTruthy();
  act(() => mic.say('प्रथमेश सपकाळ नेहमीचं दूध दिलं'));
  await screen.findByText('Test mode · 2 matched');
  expect(screen.getByText(/Prathmesh Sapkal · Cow 500 ml · 3 packets · ₹75.00/)).toBeTruthy();
  act(() => mic.say('Reema Kadam delivered'));
  await screen.findByText(/Customer found in the register/);
  expect(db.from.mock.calls.length).toBe(queries);
  expect(db.upsert).not.toHaveBeenCalled();
  expect(db.rpc).not.toHaveBeenCalled();
  expect(rows[0].delivery_items[0].planned_qty).toBe(3);
  click('Stop mic');
  click('Start auto-save');
  act(() => {
    mic.say('Prathmesh Sapkal delivered');
    active.say('Prathmesh Sapkal milk deliver ed');
  });
  await screen.findByText('Mic on · 1 saved');
  expect(db.rpc).toHaveBeenCalledTimes(1);
  expect(db.rpc.mock.calls[0][1].p_items[0].qty).toBe(3);
});
it('blocks negative endings and conflicting negative alternatives, then accepts the next order', async () => {
  vi.stubGlobal('SpeechRecognition', MockSpeech);
  await start();
  click('Start auto-save');
  act(() => {
    active.say('Prathmesh Sapkal दूध दिलं');
    active.say('नाय');
  });
  await screen.findByText(/No delivery saved/);
  act(() =>
    active.onresult({
      results: [
        {
          isFinal: true,
          length: 2,
          0: { transcript: 'Prathmesh Sapkal delivered' },
          1: { transcript: 'Prathmesh Sapkal not delivered' },
        },
      ],
    }),
  );
  await screen.findByText(/conflicting orders/);
  expect(db.rpc).not.toHaveBeenCalled();
  act(() => active.say('Prathmesh Sapkal तीन पाकिटं दिली'));
  await screen.findByText('Mic on · 1 saved', {}, { timeout: 1800 });
  expect(db.rpc.mock.calls[0][1].p_items[0].qty).toBe(3);
});

it('requires a fresh affirmative answer before billing a neighbouring name',async()=>{
 rows.push(stop('9','Riya Rana'));
 vi.stubGlobal('SpeechRecognition',MockSpeech);
 await start();click('Start auto-save');
 act(()=>active.say('Rina Rana delivered'));
 await screen.findByText(/Did you mean Riya Rana/);
 expect(db.rpc).not.toHaveBeenCalled();
 act(()=>active.say('नाही'));
 await screen.findByText(/No delivery saved/);
 expect(db.rpc).not.toHaveBeenCalled();
 act(()=>active.say('Rina Rana delivered'));
 await screen.findByText(/Did you mean Riya Rana/);
 act(()=>active.say('yes'));
 await screen.findByText('Mic on · 1 saved');
 expect(db.rpc).toHaveBeenCalledTimes(1);
});
it('does not close a two-product stop with a single named product',()=>{
 const a=stop('42','Vilas Kendre');
 a.delivery_items.push({...a.delivery_items[0],product_id:'b'});
 expect(autoDelivery('Vilas Kendre 2 packets Gokul',{date:'2026-12-29',rows:[a],products:[milk,{...litre,id:'b',brand:'Other',name:'Other'}],plans:[],canEdit:()=>true})).toBe('manyPlans');
});
