/** Bastywin logo: the Bastyon ring with a spark in the middle (offline intelligence). */
export function BastywinMark({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="bw-ring" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#5a9bff" />
          <stop offset="1" stopColor="#2a55b8" />
        </linearGradient>
      </defs>
      <path
        d="M14 6 L22 14 A24 24 0 0 1 42 14 L50 6 L58 14 L50 22 A24 24 0 0 1 50 42 L58 50 L50 58 L42 50 A24 24 0 0 1 22 50 L14 58 L6 50 L14 42 A24 24 0 0 1 14 22 L6 14 Z M32 18 A14 14 0 1 0 32 46 A14 14 0 1 0 32 18 Z"
        fill="url(#bw-ring)"
        fillRule="evenodd"
      />
      <path d="M32 22 L35 29 L42 32 L35 35 L32 42 L29 35 L22 32 L29 29 Z" fill="#5a9bff" />
    </svg>
  )
}
