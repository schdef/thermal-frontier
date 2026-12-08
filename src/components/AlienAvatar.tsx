import type { CSSProperties } from 'react';

export type AlienMood = 'idle' | 'happy' | 'competitive' | 'sad';
export type AlienVariant = 'solis' | 'ordo' | 'kel' | 'krell';

export interface AlienAvatarProps {
  characterId: string;
  size?: number;
  mood?: AlienMood;
  label?: string;
  accentColor?: string;
  className?: string;
}

const DEFAULT_ACCENT: Record<AlienVariant, string> = {
  solis: '#22d3ee',
  ordo: '#38bdf8',
  kel: '#f97316',
  krell: '#a855f7',
};

/** Resolve commander IDs, corporation names, or rival IDs onto one of the 4 alien archetypes. */
export function resolveAlienVariant(characterId: string): AlienVariant {
  const key = characterId.trim().toLowerCase();
  if (key.includes('ordo') || key.includes('caelum') || key === 'rival-1') {
    return 'ordo';
  }
  if (key.includes('kel') || key.includes('vanguard') || key === 'rival-2') {
    return 'kel';
  }
  if (key.includes('krell') || key.includes('helios') || key === 'rival-3') {
    return 'krell';
  }
  return 'solis';
}

export function AlienAvatar({
  characterId,
  size = 44,
  mood = 'idle',
  label,
  accentColor,
  className = '',
}: AlienAvatarProps) {
  const variant = resolveAlienVariant(characterId);
  const accent = accentColor ?? DEFAULT_ACCENT[variant];
  const isHappy = mood === 'happy';
  const isSad = mood === 'sad';
  const isCompetitive = mood === 'competitive';

  const classes = [
    'tf-alien-avatar',
    `tf-alien-avatar--${variant}`,
    `tf-alien-mood--${mood}`,
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={classes}
      style={{ '--alien-accent': accent } as CSSProperties}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      xmlns="http://www.w3.org/2000/svg"
    >
      {/* Dark space medallion backdrop */}
      <circle
        cx="32"
        cy="34"
        r="26"
        fill="#081426"
        stroke={accent}
        strokeWidth="2.2"
        strokeOpacity="0.85"
      />
      <circle cx="32" cy="34" r="22.5" fill={accent} fillOpacity="0.12" />

      <g className="tf-alien-body">
        {variant === 'solis' && (
          <>
            {/* Twin wobbling radar antennae */}
            <g className="tf-alien-antenna">
              <path
                d="M 23 19 Q 17 10 14 7"
                fill="none"
                stroke="#67e8f9"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <circle cx="14" cy="7" r="3.2" fill="#22d3ee" stroke="#ecfeff" strokeWidth="1.2" />
              <path
                d="M 41 19 Q 47 10 50 7"
                fill="none"
                stroke="#67e8f9"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <circle cx="50" cy="7" r="3.2" fill="#22d3ee" stroke="#ecfeff" strokeWidth="1.2" />
            </g>

            {/* Alien head + quirky side sensor fins */}
            <polygon points="12,32 19,28 19,38" fill="#0891b2" stroke="#67e8f9" strokeWidth="1.2" />
            <polygon points="52,32 45,28 45,38" fill="#0891b2" stroke="#67e8f9" strokeWidth="1.2" />
            <ellipse
              cx="32"
              cy="35"
              rx="16.5"
              ry="17.5"
              fill="#0e7490"
              stroke="#67e8f9"
              strokeWidth="1.8"
            />
            <ellipse cx="32" cy="33" rx="13.5" ry="13.5" fill="#155e75" />

            {/* Three-eyed sensor visor */}
            <rect
              x="18.5"
              y="24"
              width="27"
              height="10.5"
              rx="5.2"
              fill="#042f2e"
              stroke="#22d3ee"
              strokeWidth="1.5"
            />
            <g className="tf-alien-eyes">
              <circle cx="24" cy="29.2" r="2.9" fill="#ecfeff" />
              <circle cx="32" cy="28" r="3.3" fill="#ecfeff" />
              <circle cx="40" cy="29.2" r="2.9" fill="#ecfeff" />
              <circle cx={isCompetitive ? 24.7 : 24} cy={isSad ? 30 : 29.2} r="1.4" fill="#083344" />
              <circle cx={isCompetitive ? 32.7 : 32} cy={isSad ? 28.8 : 28} r="1.6" fill="#083344" />
              <circle cx={isCompetitive ? 40.7 : 40} cy={isSad ? 30 : 29.2} r="1.4" fill="#083344" />
            </g>
            {isCompetitive && (
              <>
                <line x1="20" y1="22.5" x2="27" y2="24.5" stroke="#fef08a" strokeWidth="1.8" strokeLinecap="round" />
                <line x1="44" y1="22.5" x2="37" y2="24.5" stroke="#fef08a" strokeWidth="1.8" strokeLinecap="round" />
              </>
            )}

            {/* Quirky grin / expression */}
            {isHappy ? (
              <path
                d="M 23 40 Q 32 49 41 40 Z"
                fill="#ecfeff"
                stroke="#22d3ee"
                strokeWidth="1.4"
              />
            ) : isSad ? (
              <path
                d="M 24 44 Q 32 39 40 44"
                fill="none"
                stroke="#a5f3fc"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            ) : (
              <path
                d="M 24 41 Q 32 46.5 40 40.5"
                fill="none"
                stroke="#ecfeff"
                strokeWidth="2.3"
                strokeLinecap="round"
              />
            )}
          </>
        )}

        {variant === 'ordo' && (
          <>
            {/* Glass bubble space helmet rim */}
            <circle
              cx="32"
              cy="33"
              r="20.5"
              fill="#0c4a6e"
              fillOpacity="0.45"
              stroke="#7dd3fc"
              strokeWidth="2"
            />
            <path
              d="M 19 20 Q 25 14 34 15"
              fill="none"
              stroke="#e0f2fe"
              strokeWidth="2"
              strokeLinecap="round"
              opacity="0.7"
            />

            {/* Chubby tentacle bobble top */}
            <g className="tf-alien-antenna">
              <path
                d="M 32 16 Q 36 9 41 11"
                fill="none"
                stroke="#38bdf8"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <circle cx="41.5" cy="11" r="2.6" fill="#bae6fd" />
            </g>

            {/* Chubby alien head */}
            <ellipse
              cx="32"
              cy="35.5"
              rx="15"
              ry="13.5"
              fill="#0284c7"
              stroke="#7dd3fc"
              strokeWidth="1.6"
            />

            {/* Squiggly tentacles */}
            <path
              d="M 21 47 Q 18 53 23 55 M 29 48.5 Q 29 55 32 55.5 M 37 48.5 Q 39 55 42 54 M 43 46 Q 47 51 44 54"
              fill="none"
              stroke="#38bdf8"
              strokeWidth="2.6"
              strokeLinecap="round"
            />

            {/* Goofy wide eyes */}
            <g className="tf-alien-eyes">
              <circle cx="25.5" cy="31.5" r="5.3" fill="#f8fafc" stroke="#082f49" strokeWidth="1.2" />
              <circle cx="38.5" cy="31.5" r="4.6" fill="#f8fafc" stroke="#082f49" strokeWidth="1.2" />
              <circle cx={isCompetitive ? 27 : 26} cy={isSad ? 33 : 31.5} r="2.2" fill="#0f172a" />
              <circle cx={isCompetitive ? 39.8 : 38} cy={isSad ? 33 : 31.5} r="1.9" fill="#0f172a" />
              <circle cx="25" cy="30.2" r="0.8" fill="#ffffff" />
              <circle cx="37.5" cy="30.2" r="0.8" fill="#ffffff" />
            </g>

            {/* Goofy mouth */}
            {isHappy ? (
              <ellipse cx="32" cy="42" rx="5.5" ry="3.6" fill="#082f49" stroke="#bae6fd" strokeWidth="1.3" />
            ) : isSad ? (
              <path d="M 26 43.5 Q 32 39.5 38 43.5" fill="none" stroke="#e0f2fe" strokeWidth="2.2" strokeLinecap="round" />
            ) : (
              <path d="M 25 41.5 Q 32 45 39 41" fill="none" stroke="#e0f2fe" strokeWidth="2.2" strokeLinecap="round" />
            )}
          </>
        )}

        {variant === 'kel' && (
          <>
            {/* Fiery crystal horns */}
            <g className="tf-alien-antenna">
              <polygon points="18,24 12,8 25,19" fill="#fb923c" stroke="#fef08a" strokeWidth="1.4" />
              <polygon points="46,24 52,8 39,19" fill="#fb923c" stroke="#fef08a" strokeWidth="1.4" />
            </g>

            {/* Jagged volcanic alien head */}
            <path
              d="M 16 32 Q 16 18 32 18 Q 48 18 48 32 Q 49 48 32 51 Q 15 48 16 32 Z"
              fill="#c2410c"
              stroke="#fdba74"
              strokeWidth="1.8"
            />
            <ellipse cx="32" cy="31" rx="12" ry="8.5" fill="#9a3412" opacity="0.65" />

            {/* Big expressive cyclops-plus-mini eye or giant central eye */}
            <g className="tf-alien-eyes">
              <circle cx="32" cy="30" r="7.2" fill="#fffbeb" stroke="#431407" strokeWidth="1.5" />
              <circle cx={isCompetitive ? 33.6 : 32} cy={isSad ? 31.6 : 30} r="3.4" fill="#ea580c" />
              <circle cx={isCompetitive ? 33.8 : 32} cy={isSad ? 31.6 : 30} r="1.7" fill="#0f172a" />
              <circle cx="30.5" cy="28" r="1.2" fill="#ffffff" />
            </g>
            <path
              d={isSad ? 'M 23 23 Q 32 25 41 23' : 'M 23 21.5 L 32 24.5 L 41 21.5'}
              fill="none"
              stroke="#fef08a"
              strokeWidth="2.2"
              strokeLinecap="round"
            />

            {/* Jagged rock-tooth grin */}
            {isSad ? (
              <path
                d="M 23 44 Q 32 39 41 44"
                fill="none"
                stroke="#fed7aa"
                strokeWidth="2.3"
                strokeLinecap="round"
              />
            ) : (
              <g>
                <path
                  d="M 22 40.5 Q 32 47.5 42 40.5 Z"
                  fill="#431407"
                  stroke="#fdba74"
                  strokeWidth="1.3"
                />
                <polygon points="25,41.2 27.5,44.2 30,41.5" fill="#fef08a" />
                <polygon points="34,41.5 36.5,44.2 39,41.2" fill="#fef08a" />
              </g>
            )}
          </>
        )}

        {variant === 'krell' && (
          <>
            {/* Gold antenna bobble + crystal crown */}
            <g className="tf-alien-antenna">
              <line x1="32" y1="18" x2="32" y2="8" stroke="#fbbf24" strokeWidth="2.2" strokeLinecap="round" />
              <circle cx="32" cy="7" r="3.2" fill="#fbbf24" stroke="#fef3c7" strokeWidth="1.2" />
              <polygon points="22,22 25,13 29,20" fill="#e9d5ff" stroke="#c084fc" strokeWidth="1.1" />
              <polygon points="42,22 39,13 35,20" fill="#e9d5ff" stroke="#c084fc" strokeWidth="1.1" />
            </g>

            {/* Twin pointed tycoon ears */}
            <polygon points="17,32 7,26 15,38" fill="#7e22ce" stroke="#d8b4fe" strokeWidth="1.3" />
            <polygon points="47,32 57,26 49,38" fill="#7e22ce" stroke="#d8b4fe" strokeWidth="1.3" />

            {/* Alien head */}
            <path
              d="M 18 33 Q 18 19 32 19 Q 46 19 46 33 Q 46 49 32 51 Q 18 49 18 33 Z"
              fill="#6b21a8"
              stroke="#c084fc"
              strokeWidth="1.8"
            />

            {/* Eyes + gold monocle & arched brow */}
            <g className="tf-alien-eyes">
              <ellipse cx="26" cy="31.5" rx="3.4" ry="3.8" fill="#faf5ff" />
              <ellipse cx="38" cy="31.5" rx="3.8" ry="4.2" fill="#faf5ff" />
              <circle cx={isCompetitive ? 26.8 : 26} cy={isSad ? 32.8 : 31.5} r="1.6" fill="#1e1b4b" />
              <circle cx={isCompetitive ? 38.8 : 38} cy={isSad ? 32.8 : 31.5} r="1.8" fill="#1e1b4b" />
              {/* Gold monocle */}
              <circle cx="38" cy="31.5" r="5.6" fill="none" stroke="#fbbf24" strokeWidth="1.6" />
              <line x1="43.5" y1="33" x2="45" y2="41" stroke="#fbbf24" strokeWidth="1.1" strokeDasharray="1.5 1.2" />
            </g>
            <path
              d={isSad ? 'M 22 26 Q 26 27.5 30 25.5' : 'M 22 25.5 Q 26 22.5 30 25.5'}
              fill="none"
              stroke="#e9d5ff"
              strokeWidth="1.8"
              strokeLinecap="round"
            />

            {/* Tycoon smirk */}
            {isHappy ? (
              <path d="M 24 41 Q 32 47.5 40 40.5" fill="none" stroke="#fef08a" strokeWidth="2.4" strokeLinecap="round" />
            ) : isSad ? (
              <path d="M 25 44 Q 32 40 39 44" fill="none" stroke="#e9d5ff" strokeWidth="2.1" strokeLinecap="round" />
            ) : (
              <path d="M 26 42 Q 33 44.5 39.5 39.5" fill="none" stroke="#f3e8ff" strokeWidth="2.2" strokeLinecap="round" />
            )}
          </>
        )}
      </g>

      {/* Happy celebration sparkles */}
      {isHappy && (
        <g className="tf-alien-sparkles" fill="#fef08a">
          <circle cx="13" cy="18" r="1.6" />
          <circle cx="51" cy="19" r="1.4" />
        </g>
      )}
    </svg>
  );
}
