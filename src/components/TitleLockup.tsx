interface TitleLockupProps {
  isLight: boolean;
}

export function TitleLockup({ isLight }: TitleLockupProps) {
  const fill = isLight ? '#FFF9EE' : '#183044';
  const accent = '#D9643D';
  const stroke = isLight ? 'rgba(18, 36, 52, 0.42)' : 'rgba(255, 250, 240, 0.52)';
  const rule = isLight ? 'rgba(255, 249, 238, 0.55)' : 'rgba(24, 48, 68, 0.28)';

  return (
    <div className="flex flex-col items-center select-none pointer-events-none">
      {/* Delicate engraved swift crest mark */}
      <svg
        width="54"
        height="26"
        viewBox="0 0 54 26"
        fill="none"
        aria-hidden="true"
        className="mb-1.5 drop-shadow-[0_2px_6px_rgba(14,30,44,0.25)]"
      >
        <path
          d="M3 13H17"
          stroke={rule}
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <path
          d="M37 13H51"
          stroke={rule}
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <path
          d="M21 15.5C24.5 14 27 9.5 31 6.5C30 11 29.2 13.8 33.5 15.2C30.2 16 28.4 17.5 27 20C26.2 17.6 24.4 16.5 21 15.5Z"
          fill={accent}
        />
        <path
          d="M25.5 13.5C23 11.5 20.5 10.5 19.5 9.5C21.8 11.6 23.4 13 24.6 15"
          stroke={fill}
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>

      {/* Bespoke serif display lockup */}
      <svg
        viewBox="0 0 460 96"
        className="w-[min(86vw,430px)] h-auto overflow-visible"
        role="img"
        aria-label="Windwards"
      >
        <text
          x="230"
          y="72"
          textAnchor="middle"
          fill={fill}
          stroke={stroke}
          strokeWidth={isLight ? '1.4' : '1.8'}
          paintOrder="stroke fill"
          style={{
            fontFamily: '"Fraunces", Georgia, serif',
            fontWeight: 800,
            fontSize: '74px',
            letterSpacing: '-0.025em',
            filter: isLight
              ? 'drop-shadow(0 8px 22px rgba(6, 16, 28, 0.52))'
              : 'drop-shadow(0 6px 20px rgba(255, 250, 238, 0.72)) drop-shadow(0 2px 6px rgba(14, 30, 44, 0.16))',
          }}
        >
          Windwards
        </text>
      </svg>
    </div>
  );
}
