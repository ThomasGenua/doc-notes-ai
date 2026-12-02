/** Decorative artwork for the product tour and workspace headers. */
export function SignalArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 600 450" className={className} aria-hidden="true" focusable="false" fill="none">
      <g stroke="currentColor" strokeWidth="1" opacity=".28">
        {Array.from({ length: 12 }, (_, i) => (
          <path key={i} d={`M${-92 + i * 9} 452C${150 + i * 6} 390 ${-6 + i * 7} 215 ${229 + i * 8} 180S${472 + i * 9} 99 ${562 + i * 10} -25`} />
        ))}
      </g>
      <g transform="translate(510 58) rotate(15)" stroke="#ff9878" strokeWidth="12" strokeLinecap="round">
        <path d="M-28 0h56M0-28v56M-20-20l40 40M-20 20l40-40" />
      </g>
      <path d="M57 79c5 16 8 20 22 23-14 4-18 9-22 24-4-15-8-20-22-24 14-3 18-8 22-23Z" fill="#ffd166" />
      <path d="M63 371c22 41 62 9 46-8-16-17-38 26-6 39 19 8 42-1 55-15" stroke="#ad9af5" strokeWidth="8" strokeLinecap="round" />
      <circle cx="552" cy="336" r="6" fill="#ffd166" />
    </svg>
  );
}
