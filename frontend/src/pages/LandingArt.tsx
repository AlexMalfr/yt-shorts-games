import styles from './LandingPage.module.css';

// The two mascots from Potager vs Horde, drawn at poster scale.
function Bloom() {
  return (
    <g transform="translate(192 162) rotate(-12)">
      <g className={styles['bloom']}>
        <path
          fill="var(--primary)"
          d="M-19 107Q-123 112-116 56Q-52 46-19 107M17 98Q107 104 122 42Q51 38 17 98"
        />
        <g fill="var(--team-a)">
          {Array.from({ length: 8 }, (_, i) => (
            <ellipse key={i * 45} transform={`rotate(${i * 45})`} cy="-66" rx="33" ry="38" />
          ))}
        </g>
        <circle r="63" fill="var(--score)" />
        <g stroke="none">
          <path fill="#ffb400" d="M-55 14A57 57 0 0 0 54 18Q0 77-55 14" />
          <ellipse cx="-23" cy="-39" rx="14" ry="6" fill="white" transform="rotate(-25 -23 -39)" />
          <ellipse cx="-9" cy="-5" rx="8" ry="16" />
          <ellipse cx="33" cy="-5" rx="8" ry="16" />
          <g fill="#ff8f54">
            <ellipse cx="-29" cy="12" rx="10" ry="6" />
            <ellipse cx="45" cy="11" rx="8" ry="5" />
          </g>
        </g>
        <path d="M-4 17Q12 23 27 16Q24 38 12 38Q0 38-4 17Z" />
        <path d="M6 32Q11 25 19 30Q14 39 6 32" fill="#ff7da2" stroke="none" />
      </g>
    </g>
  );
}

function Critter() {
  return (
    <g transform="translate(402 138) rotate(12)">
      <g className={styles['critter']}>
        <g fill="var(--team-b)">
          <ellipse cx="-54" cy="-74" rx="21" ry="48" transform="rotate(-25 -54 -74)" />
          <ellipse cx="56" cy="-76" rx="21" ry="48" transform="rotate(32 56 -76)" />
          <rect x="-89" y="-66" width="178" height="145" rx="54" />
        </g>
        <path d="M-83 26Q-78 76-15 73H30Q85 69 83 11Q44 82-83 26" fill="#bb1682" stroke="none" />
        <path d="M50 -47Q67 -44 68 -27" fill="none" stroke="#ff98e3" />
        <ellipse cx="-14" cy="-6" rx="57" ry="45" fill="var(--text)" />
        <g stroke="none">
          <ellipse cx="-32" cy="-4" rx="25" ry="32" />
          <circle cx="-41" cy="-16" r="10" fill="white" />
          <circle cx="-25" cy="7" r="4" fill="white" />
        </g>
        <rect x="-22" y="46" width="25" height="25" rx="6" fill="var(--text)" strokeWidth="6" />
        <path d="M-40 44Q-16 51 9 44" fill="none" strokeWidth="6" />
      </g>
    </g>
  );
}

const shell =
  'M-125-94H125Q193-94 208-18L235 93C250 156 185 178 148 132L101 71H-101L-148 132C-185 178-250 156-235 93L-208-18Q-193-94-125-94Z';

function Gamepad() {
  return (
    <g transform="translate(320 294) rotate(-10)">
      <path d={shell} transform="translate(0 13)" fill="#172577" />
      <path d={shell} fill="var(--brand)" />
      <path
        d="M-201 -10Q-185 -86-125 -86H125Q181 -86 198 -26Q172 -65 126 -65H-119Q-174 -65 -201 -10"
        fill="#6999ff"
        stroke="none"
      />
      <path
        d="M-175 -67Q-157 -81 -124 -81H-80M111 -81H131"
        stroke="var(--text)"
        fill="none"
        strokeWidth="6"
      />
      <path
        d="M-229 80Q-216 172-149 93L-107 44H107L149 93Q216 172 229 80C247 137 191 172 151 126L104 64H-104L-151 126C-191 172-247 137-229 80"
        fill="#163acc"
        stroke="none"
      />
      <g transform="translate(-125 -7)">
        <path d="M-20-54H20V-20H54V20H20V54H-20V20H-54V-20H-20Z" transform="translate(0 7)" />
        <path d="M-20-54H20V-20H54V20H20V54H-20V20H-54V-20H-20Z" fill="#26314e" />
        <path d="M-11-25V-45H10M-44 0V-11H-29" stroke="#6b7a99" fill="none" strokeWidth="5" />
      </g>
      <g strokeWidth="6">
        {[
          { x: 138, y: -47, color: 'var(--score)' },
          { x: 97, y: -7, color: 'var(--team-a)' },
          { x: 179, y: -7, color: 'var(--team-b)' },
          { x: 138, y: 33, color: 'var(--primary)' },
        ].map(({ x, y, color }) => (
          <g key={color} transform={`translate(${x} ${y})`}>
            <circle cy="5" r="23" />
            <circle r="23" fill={color} />
            <path d="M-12 -4Q-9 -13 1 -13" stroke="white" strokeWidth="5" fill="none" />
          </g>
        ))}
      </g>
      {[-43, 43].map((x) => (
        <g key={x} transform={`translate(${x} 40)`}>
          <circle r="33" cy="4" />
          <circle r="30" fill="#26314e" strokeWidth="6" />
          <path d="M-17-7Q-12-19 3-18" fill="none" stroke="#617290" strokeWidth="6" />
        </g>
      ))}
      <path d="M-44-31H-30M30-31H44" strokeWidth="11" />
      <path d="M-1 -54L-17 -27H-3L-9 -7L17 -38H3L10 -54Z" stroke="none" fill="var(--text)" />
    </g>
  );
}

export function LandingArt() {
  return (
    <svg
      className={styles['art']}
      viewBox="0 0 640 510"
      fill="var(--border-arcade)"
      stroke="var(--border-arcade)"
      strokeWidth="9"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <g stroke="none">
        <path fill="var(--score)" d="M47 87L9 172L45 163L35 213L91 130L52 140L83 79Z" />
        <path fill="var(--primary)" d="M558 53L495 128L540 115L519 175L615 81L557 102L602 42Z" />
        <path fill="var(--team-a)" d="M508 417L592 376L579 409L637 391L535 468L552 425Z" />
        {[
          [93, 46, 22],
          [297, 55, 17],
          [594, 287, 36],
          [261, 448, 22],
          [35, 361, 25],
        ].map(([x, y, r]) => (
          <path
            key={x}
            fill="var(--text)"
            transform={`translate(${x} ${y}) scale(${r})`}
            d="M0-1Q.1-.1 1 0Q.1.1 0 1Q-.1.1-1 0Q-.1-.1 0-1"
          />
        ))}
      </g>
      <path d="M46 281L10 265M60 260L29 233" stroke="var(--team-a)" />
      <path d="M575 206L616 192M570 185L594 162" stroke="var(--team-b)" />
      <path d="M362 426L380 469M389 420L407 441" stroke="var(--score)" />
      <Bloom />
      <Critter />
      <Gamepad />
    </svg>
  );
}
