import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { buildScene, findStop } from '../charts/scene.ts';
import type { Mark, Scene } from '../charts/scene.ts';
import type { ChartSpec } from '../charts/spec.ts';
import type { Table } from '../data/table.ts';

const HEIGHT = 300;

export function ChartView({ table, rows, spec, title, showNumbers }: {
  table: Table;
  rows: Int32Array;
  spec: ChartSpec;
  title: string;
  showNumbers: boolean;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const element = holder.current!;
    const measure = () => setWidth(Math.max(240, Math.floor(element.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const scene = useMemo(() => (width > 0 ? buildScene(table, rows, spec, width, HEIGHT) : null), [table, rows, spec, width]);

  return (
    <div ref={holder} className="chart-holder">
      {scene?.problem && <p className="chart-problem">{scene.problem}</p>}
      {scene && !scene.problem && (
        <>
          {showNumbers ? <Numbers scene={scene} title={title} /> : <Drawing scene={scene} title={title} />}
          {scene.notes.map((note) => <p key={note} className="chart-note">{note}</p>)}
        </>
      )}
    </div>
  );
}

const MOST_NUMBERS = 500;

/** The same figures as a table, for reading exactly or for a screen reader. */
function Numbers({ scene, title }: { scene: Scene; title: string }) {
  const { header, rows } = scene.numbers;
  return (
    <div className="numbers" tabIndex={0} role="region" aria-label={`Numbers for ${title}`}>
      <table>
        <thead><tr>{header.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead>
        <tbody>
          {rows.slice(0, MOST_NUMBERS).map((row, r) => (
            <tr key={r}>{row.map((cell, i) => (i === 0 ? <th key={i} scope="row">{cell}</th> : <td key={i}>{cell}</td>))}</tr>
          ))}
        </tbody>
      </table>
      {rows.length > MOST_NUMBERS && <p className="chart-note">The first {MOST_NUMBERS} of {rows.length.toLocaleString('en-US')} lines.</p>}
    </div>
  );
}

function Drawing({ scene, title }: { scene: Scene; title: string }) {
  const [picked, setPicked] = useState<{ scene: Scene; index: number } | null>(null);
  const hint = useId();
  // A stop from before the chart changed may not exist any more.
  const active = picked?.scene === scene ? picked.index : -1;
  const stop = scene.stops[active];
  const { stops, plot } = scene;
  const pick = (index: number) => setPicked(index < 0 ? null : { scene, index });

  const onPointer = (event: React.PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const index = findStop(scene, event.clientX - box.left, event.clientY - box.top);
    if (index !== active) pick(index);
  };
  const onKey = (event: React.KeyboardEvent) => {
    const last = stops.length - 1;
    const to = {
      ArrowRight: Math.min(last, active + 1), ArrowDown: Math.min(last, active + 1),
      ArrowLeft: Math.max(0, active - 1), ArrowUp: Math.max(0, active - 1), Home: 0, End: last, Escape: -1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    pick(to);
  };

  // The marks do not change while the pointer moves, so they are not drawn again.
  const still = useMemo(() => <Still scene={scene} />, [scene]);

  return (
    <div className="chart">
      {scene.legend.length > 0 && (
        <ul className="legend">
          {scene.legend.map((item) => <li key={item.label}><i className={`swatch slot-${item.slot}`} />{item.label}</li>)}
        </ul>
      )}
      <div
        className="drawing" tabIndex={0} role="group" aria-label={`Chart: ${title}`} aria-describedby={hint}
        onKeyDown={onKey} onBlur={() => pick(-1)}
      >
        <svg width={scene.width} height={scene.height} onPointerMove={onPointer} onPointerDown={onPointer} onPointerLeave={() => pick(-1)}>
          {still}
          {stop && scene.pointing === 'column' && <line className="crosshair" x1={stop.x} x2={stop.x} y1={plot.y} y2={plot.y + plot.height} />}
          {stop?.hit && <rect className="lift" {...stop.hit} />}
          {stop?.slice && <path className="lift" d={slicePath({ ...stop.slice, radius: stop.slice.radius })} />}
          {stop && scene.pointing === 'nearest' && <circle className="ring" cx={stop.x} cy={stop.y} r={7} />}
          {stop?.dots?.map((dot, i) => <circle key={i} className={`dot big slot-${dot.slot}`} cx={dot.x} cy={dot.y} r={5} />)}
        </svg>
        {stop && <Tooltip scene={scene} index={active} />}
      </div>
      <p id={hint} className="unseen">Use the arrow keys to step through the values.</p>
      <p className="unseen" aria-live="polite">
        {stop && `${stop.tip.title}: ${stop.tip.lines.map((l) => `${l.value} ${l.label}`).join(', ')}`}
      </p>
    </div>
  );
}

function Tooltip({ scene, index }: { scene: Scene; index: number }) {
  const { x, y, tip } = scene.stops[index];
  const leftSide = x > scene.width / 2;
  return (
    <div className={`tooltip ${leftSide ? 'to-left' : ''}`} style={{ left: x, top: Math.max(0, Math.min(scene.height - 60, y - 20)) }} aria-hidden="true">
      <p>{tip.title}</p>
      {tip.lines.map((line, i) => (
        <div key={i}>
          {line.slot !== null && <i className={`key slot-${line.slot}`} />}
          <strong>{line.value}</strong> <span>{line.label}</span>
        </div>
      ))}
    </div>
  );
}

function Still({ scene }: { scene: Scene }) {
  return (
    <>
      {scene.grid.map((g, i) => <line key={i} className={g.baseline ? 'baseline' : 'grid'} x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} />)}
      {scene.marks.map((mark, i) => <MarkShape key={i} mark={mark} />)}
      {scene.texts.map((t, i) => (
        <text key={i} className={`text-${t.role}`} x={t.x} y={t.y} textAnchor={t.anchor} dominantBaseline="central">
          {t.text}{t.full && <title>{t.full}</title>}
        </text>
      ))}
    </>
  );
}

function MarkShape({ mark }: { mark: Mark }) {
  switch (mark.shape) {
    case 'bar': return <path className={`bar slot-${mark.slot}`} d={barPath(mark)} />;
    case 'line': return <path className={`line slot-${mark.slot}`} d={mark.runs.map((run) => `M${run.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}`).join('')} />;
    case 'dot': return <circle className={`dot slot-${mark.slot}`} cx={mark.x} cy={mark.y} r={4} />;
    case 'slice': return <path className={`slice slot-${mark.slot}`} d={slicePath(mark)} />;
  }
}

/** A rectangle with the two corners at its growing end rounded. */
function barPath({ x, y, width: w, height: h, end }: Extract<Mark, { shape: 'bar' }>): string {
  const along = end === 'up' || end === 'down' ? h : w;
  const across = end === 'up' || end === 'down' ? w : h;
  const r = end === 'none' ? 0 : Math.min(4, along, across / 2);
  const corner = (on: boolean) => (on ? r : 0);
  const [tl, tr, br, bl] = [
    corner(end === 'up' || end === 'left'), corner(end === 'up' || end === 'right'),
    corner(end === 'down' || end === 'right'), corner(end === 'down' || end === 'left'),
  ];
  return `M${x + tl} ${y}h${w - tl - tr}q${tr} 0 ${tr} ${tr}v${h - tr - br}q0 ${br} ${-br} ${br}h${bl + br - w}q${-bl} 0 ${-bl} ${-bl}v${tl + bl - h}q0 ${-tl} ${tl} ${-tl}z`;
}

function slicePath({ cx, cy, radius, from, to }: { cx: number; cy: number; radius: number; from: number; to: number }): string {
  // An arc that ends where it starts draws nothing, so a whole circle is made of two halves.
  if (to - from > Math.PI * 2 - 1e-6) return `M${cx} ${cy - radius}a${radius} ${radius} 0 1 1 0 ${radius * 2}a${radius} ${radius} 0 1 1 0 ${-radius * 2}z`;
  const at = (angle: number) => `${cx + radius * Math.sin(angle)} ${cy - radius * Math.cos(angle)}`;
  return `M${cx} ${cy}L${at(from)}A${radius} ${radius} 0 ${to - from > Math.PI ? 1 : 0} 1 ${at(to)}z`;
}
