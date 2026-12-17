import type { ChartKind } from '../charts/spec.ts';
import type { ColumnType } from '../data/table.ts';

const CHARTS: Record<ChartKind, React.ReactNode> = {
  bar: <path d="M2.5 13.5v-5M8 13.5v-11M13.5 13.5V6" strokeWidth="3" />,
  line: <path d="M1.5 11.5 6 6.5l3.5 3 5-6.5" />,
  scatter: <path d="M3 12h.01M6 7.5h.01M9 10h.01M10.5 4.5h.01M13.5 7h.01M13 2.5h.01" strokeWidth="2.6" />,
  pie: <path d="M8 8V1.8A6.2 6.2 0 1 0 14.2 8zM10.5 5.5V1.9a6 6 0 0 1 3.6 3.6z" />,
  histogram: <path d="M2 13.5V11M5 13.5V7M8 13.5v-11M11 13.5V6M14 13.5V10" strokeWidth="2.6" />,
};

const TYPES: Record<ColumnType, React.ReactNode> = {
  number: <path d="M6.5 2.5 5 13.5M11 2.5 9.5 13.5M2.5 6h11M2.5 10h11" />,
  date: <path d="M2.5 4h11v9.5h-11zM2.5 7h11M5.5 2v3M10.5 2v3" />,
  text: <path d="M3 4V2.8h10V4M8 2.8v10.4M6 13.2h4" />,
};

const OTHERS = {
  close: <path d="m4 4 8 8M12 4l-8 8" />,
  plus: <path d="M8 3v10M3 8h10" />,
  more: <path d="M8 3.5h.01M8 8h.01M8 12.5h.01" strokeWidth="2.4" />,
  up: <path d="m4 10 4-4 4 4" />,
  down: <path d="m4 6 4 4 4-4" />,
};

export type IconName = ChartKind | ColumnType | keyof typeof OTHERS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
      {{ ...CHARTS, ...TYPES, ...OTHERS }[name]}
    </svg>
  );
}
