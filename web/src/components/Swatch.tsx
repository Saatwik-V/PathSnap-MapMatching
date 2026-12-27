import type { LayerId } from '../map/palette';

/** A short sample of the line a layer is drawn with on the map, in the map's own colours. */
export function Swatch({ id }: { id: LayerId }) {
  const common = { width: 38, height: 14, viewBox: '0 0 38 14', 'aria-hidden': true, focusable: false } as const;
  switch (id) {
    case 'network':
      return (
        <svg {...common}>
          <path d="M1 10 L14 4 L24 9 L37 3" fill="none" stroke={'var(--c-network)'} strokeWidth="1.5" />
        </svg>
      );
    case 'gps':
      return (
        <svg {...common}>
          <g fill={'var(--c-gps)'} stroke={'var(--c-gps-stroke)'} strokeWidth="1">
            <circle cx="7" cy="8" r="3" />
            <circle cx="19" cy="5" r="3" />
            <circle cx="31" cy="9" r="3" />
          </g>
        </svg>
      );
    case 'snap':
      return (
        <svg {...common}>
          <path d="M6 3 L8 11 M19 4 L18 11 M31 2 L32 11" stroke={'var(--c-onroute)'} strokeWidth="1" />
          <g fill={'var(--c-gps)'} stroke={'var(--c-gps-stroke)'} strokeWidth="1">
            <circle cx="6" cy="3" r="2.2" />
            <circle cx="19" cy="4" r="2.2" />
            <circle cx="31" cy="2.4" r="2.2" />
          </g>
          <path d="M2 11.5 H36" stroke={'var(--c-onroute)'} strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
    case 'truth':
      return (
        <svg {...common}>
          <path d="M2 7 H36" stroke={'var(--c-truth-band)'} strokeWidth="6" strokeLinecap="round" />
          <path d="M18 3.8 L22 7 L18 10.2" fill="none" stroke={'var(--c-truth-chevron)'} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'onRoute':
      return (
        <svg {...common}>
          <path d="M2 7 H36" stroke={'var(--c-truth-band)'} strokeWidth="6" strokeLinecap="round" />
          <path d="M2 7 H36" stroke={'var(--c-onroute)'} strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      );
    case 'twin':
      return (
        <svg {...common}>
          <path d="M2 7 H36" stroke="var(--c-halo)" strokeWidth="6.5" strokeLinecap="round" />
          <path d="M2 7 H36" stroke={'var(--c-twin)'} strokeWidth="3.5" strokeLinecap="round" />
          <path d="M20 3.8 L16 7 L20 10.2" fill="none" stroke="var(--c-halo)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M20 3.8 L16 7 L20 10.2" fill="none" stroke={'var(--c-twin-chevron)'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'offRoute':
      return (
        <svg {...common}>
          <path d="M2 7 H36" stroke={'var(--c-offroute)'} strokeWidth="2.75" strokeDasharray="6 3.5" strokeLinecap="round" />
        </svg>
      );
  }
}
