import React from 'react';

export function Sparkline({
  data,
  height = 34,
  color = '#38bdf8'
}: {
  data: number[];
  height?: number;
  color?: string;
}) {
  const w = 180;
  const pts = data.length > 1 ? data : [0, 0];
  const max = Math.max(1024, ...pts);
  const step = w / (pts.length - 1);
  const coords = pts.map((v, i) => [i * step, height - 4 - (v / max) * (height - 8)] as const);
  const line = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${w},${height} L0,${height} Z`;
  const [lx, ly] = coords[coords.length - 1];
  const gid = `sg-${color.replace('#', '')}`;

  return (
    <svg viewBox={`0 0 ${w} ${height}`} width="100%" height={height} preserveAspectRatio="none" style={{ display: 'block' }}>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.34" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gid})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={lx} cy={ly} r="2.6" fill={color} />
    </svg>
  );
}
