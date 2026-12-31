import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Row } from '../lib/deliveryRows';

// Variable-height cards, including expanded WhatsApp previews. Keep only measured
// heights for the current route. React state changes only when the window moves.
export default function RouteWindow({ rows, children }: { rows: Row[]; children: (row: Row) => ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const sizes = useRef(new Map<string, number>());
  const [range, setRange] = useState([0, 10, 0, 0]);
  const small = rows.length <= 18;
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || small) return;
    let raf = 0;
    function update() {
      raf = 0;
      const top = -el!.getBoundingClientRect().top;
      const bottom = top + innerHeight + 650;
      let y = 0,
        start = 0,
        end = 0,
        before = 0,
        last = 0;
      for (let i = 0; i < rows.length; i++) {
        const h = sizes.current.get(rows[i].id) ?? 270;
        if (y + h < top - 650) {
          start = i + 1;
          before = y + h;
        }
        if (y < bottom) {
          end = i + 1;
          last = y + h;
        }
        y += h;
      }
      const next = [start, end, before, y - last];
      setRange((old) => (old.every((x, i) => x === next[i]) ? old : next));
    }
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver((entries) => {
            for (const entry of entries) {
              const node = entry.target as HTMLElement;
              if (node.dataset.key) sizes.current.set(node.dataset.key, node.offsetHeight);
            }
            schedule();
          })
        : null;
    el.querySelectorAll('[data-key]').forEach((card) => observer?.observe(card));
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    update();
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [rows, small, range[0], range[1]]);
  if (small) return <>{rows.map(children)}</>;
  return (
    <div ref={root} style={{ paddingTop: range[2], paddingBottom: range[3] }}>
      {rows.slice(range[0], range[1]).map((row) => (
        <div key={row.id} data-key={row.id} className="pb-3">
          {children(row)}
        </div>
      ))}
    </div>
  );
}
