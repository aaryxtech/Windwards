import { MedalTier } from '../game/types';

interface MedalBadgeProps {
  tier: MedalTier;
}

const MEDAL_STYLES: Record<
  Exclude<MedalTier, 'none'>,
  { label: string; outer: string; inner: string; rim: string; ribbon: string; text: string }
> = {
  driftwood: {
    label: 'Driftwood',
    outer: '#B68F6B',
    inner: '#DEC3A3',
    rim: '#7E5C42',
    ribbon: '#4F7A6F',
    text: '#5B402B',
  },
  bronze: {
    label: 'Bronze Gull',
    outer: '#C47B46',
    inner: '#E8AF7E',
    rim: '#7E4520',
    ribbon: '#2E6784',
    text: '#6A3818',
  },
  silver: {
    label: 'Silver Heron',
    outer: '#A6B5C2',
    inner: '#DCE5ED',
    rim: '#5B6D7D',
    ribbon: '#3B5E86',
    text: '#3A4D5E',
  },
  gold: {
    label: 'Gold Kingfisher',
    outer: '#DDA437',
    inner: '#FBE08C',
    rim: '#946313',
    ribbon: '#B84A35',
    text: '#7A4F0B',
  },
  sunlit: {
    label: 'Sunlit Crown',
    outer: '#E89B35',
    inner: '#FFF1B2',
    rim: '#9E481A',
    ribbon: '#1C5B7A',
    text: '#7E3610',
  },
};

export function MedalBadge({ tier }: MedalBadgeProps) {
  if (tier === 'none') return null;
  const style = MEDAL_STYLES[tier];

  return (
    <div className="flex flex-col items-center">
      <svg width="68" height="78" viewBox="0 0 68 78" fill="none" aria-hidden="true">
        {/* Dual coastal ribbon tails */}
        <path d="M22 44L14 73L24 67L30 75L34 48" fill={style.ribbon} />
        <path d="M46 44L54 73L44 67L38 75L34 48" fill={style.ribbon} opacity="0.88" />
        {/* Engraved circular medal */}
        <circle cx="34" cy="30" r="24" fill={style.outer} stroke={style.rim} strokeWidth="2" />
        <circle cx="34" cy="30" r="18.5" fill={style.inner} stroke={style.rim} strokeWidth="1.2" opacity="0.96" />
        {/* Specular top glint */}
        <path d="M20 22A16 16 0 0 1 42 15" stroke="rgba(255,255,255,0.65)" strokeWidth="2" strokeLinecap="round" />
        {/* Engraved soaring bird emblem */}
        <path
          d="M23 31.5C27.5 30 30.5 24 35.5 20.5C34.2 26 33.4 29.2 38.5 30.8C34.8 31.8 32.5 33.8 30.8 37C29.8 34 27.6 32.8 23 31.5Z"
          fill={style.rim}
          transform="translate(3, 1)"
        />
      </svg>
      <span
        className="mt-0.5 text-xs font-semibold tracking-tight"
        style={{ color: style.text }}
      >
        {style.label}
      </span>
    </div>
  );
}
