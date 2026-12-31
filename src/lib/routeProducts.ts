export const routeProducts = [
  { name: 'Hutatma Cow', brand: 'Hutatma', category: 'Cow' },
  { name: 'Hutatma Buffalo', brand: 'Hutatma', category: 'Buffalo' },
  { name: 'Gokul', brand: 'Gokul', category: '' },
  { name: 'Varna', brand: 'Varna', category: '' },
];
export function onRoute(p: { name: string; brand?: string | null; demo_batch_id?: string | null }) {
  return !p.demo_batch_id;
}
