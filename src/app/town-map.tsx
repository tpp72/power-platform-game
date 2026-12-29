import styles from "./town-map.module.css";

const trees = [
  [36, 60], [300, 40], [345, 78], [612, 60], [30, 330], [70, 372],
  [596, 338], [560, 384], [60, 520], [120, 556], [540, 540], [604, 500],
];

function Sign({ x, y, text, width }: { x: number; y: number; text: string; width: number }) {
  return (
    <g className={styles.sign} transform={`translate(${x} ${y})`}>
      <rect x={-width / 2} y={-22} width={width} height={44} rx={10} />
      <text textAnchor="middle" y={8}>
        {text}
      </text>
    </g>
  );
}

/** ภาพเมืองในหน้าแรก แต่ละย่านกดเพื่อเลื่อนไปอ่านรายละเอียดของโลกนั้น */
export function TownMap() {
  return (
    <svg className={styles.map} viewBox="0 0 640 600" role="group" aria-label="แผนที่เมืองแห่งข้อมูล">
      {/* ถนนและลานกลางเมือง */}
      <g className={styles.road} aria-hidden="true">
        <path d="M160 250 V320 H480 V250 M320 320 V450" />
        <circle cx="320" cy="320" r="46" />
      </g>
      <g className={styles.roadLine} aria-hidden="true">
        <path d="M160 262 V320 H262 M378 320 H480 V262 M320 378 V440" />
      </g>

      <g aria-hidden="true">
        {trees.map(([x, y]) => (
          <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}>
            <ellipse className={styles.shade} cx="0" cy="22" rx="22" ry="8" />
            <circle className={styles.tree} r="22" />
            <circle className={styles.treeLight} cx="-6" cy="-7" r="9" />
          </g>
        ))}
        {/* น้ำพุกลางลาน */}
        <circle className={styles.stone} cx="320" cy="320" r="25" />
        <circle className={styles.water} cx="320" cy="320" r="17" />
        <circle className={styles.stone} cx="320" cy="320" r="5" />
      </g>

      {/* หอดูข้อมูล */}
      <a href="#power-bi" className={styles.place} aria-label="Power BI ย่านหอดูข้อมูล">
        <ellipse className={styles.shade} cx="160" cy="240" rx="100" ry="15" />
        <g className={styles.outline}>
          <rect x="70" y="150" width="180" height="90" rx="8" fill="#fff3cf" />
          <rect x="112" y="62" width="96" height="178" rx="8" fill="var(--bi)" />
          <path d="M104 66 L160 26 L216 66 Z" fill="#d98e04" />
          <rect x="124" y="80" width="72" height="54" rx="5" fill="var(--ink)" />
          <rect x="76" y="166" width="22" height="34" rx="4" fill="var(--ink)" />
          <rect x="222" y="166" width="22" height="34" rx="4" fill="var(--ink)" />
          <path d="M144 240 V204 a16 16 0 0 1 32 0 V240 Z" fill="#8a5a06" />
        </g>
        <g className={styles.bars}>
          <rect x="132" y="108" width="9" height="20" />
          <rect x="146" y="92" width="9" height="36" />
          <rect x="160" y="114" width="9" height="14" />
          <rect x="174" y="98" width="9" height="30" />
        </g>
        <path className={styles.screenLine} d="M79 190 l5 -12 l5 8 l5 -14 M226 176 l5 14 l5 -10 l4 6" />
        <Sign x={160} y={164} text="Power BI" width={116} />
      </a>

      {/* ตลาด */}
      <a href="#power-apps" className={styles.place} aria-label="Power Apps ย่านตลาด">
        <ellipse className={styles.shade} cx="480" cy="240" rx="108" ry="15" />
        <g className={styles.outline}>
          <rect x="390" y="112" width="180" height="128" rx="6" fill="#ffe3e6" />
          <path d="M380 116 L398 66 H562 L580 116 Z" fill="var(--apps)" />
          <path d="M416 116 L427 66 H454 L449 116 Z M511 116 L506 66 H533 L544 116 Z" fill="#fff" />
          <rect x="398" y="200" width="66" height="40" rx="4" fill="#c98a4b" />
          <rect x="496" y="200" width="66" height="40" rx="4" fill="#c98a4b" />
          <circle cx="414" cy="196" r="9" fill="#ff9b3d" />
          <circle cx="432" cy="196" r="9" fill="#ff9b3d" />
          <circle cx="450" cy="196" r="9" fill="#ff9b3d" />
          <rect x="506" y="180" width="18" height="22" fill="#fff" transform="rotate(-9 515 191)" />
          <rect x="530" y="180" width="18" height="22" fill="#fff" transform="rotate(8 539 191)" />
        </g>
        <Sign x={480} y={148} text="Power Apps" width={150} />
      </a>

      {/* โรงงาน */}
      <a href="#power-automate" className={styles.place} aria-label="Power Automate ย่านโรงงาน">
        <ellipse className={styles.shade} cx="320" cy="572" rx="156" ry="14" />
        <g className={styles.outline}>
          <rect x="246" y="400" width="26" height="70" rx="4" fill="#9fb4c7" />
          <path d="M200 470 L250 432 V470 L300 432 V470 L350 432 V470 L400 432 L440 470 V570 H200 Z" fill="var(--automate)" />
          <path d="M300 570 V534 a20 20 0 0 1 40 0 V570 Z" fill="#123e78" />
          <rect x="216" y="526" width="60" height="22" rx="4" fill="#d7e8ff" />
          <rect x="364" y="526" width="60" height="22" rx="4" fill="#d7e8ff" />
          <rect x="432" y="546" width="56" height="16" rx="8" fill="#5d6f7f" />
          <rect x="440" y="524" width="22" height="22" rx="3" fill="#e0a868" />
          <rect x="152" y="546" width="56" height="16" rx="8" fill="#5d6f7f" />
          <rect x="166" y="524" width="22" height="22" rx="3" fill="#e0a868" />
        </g>
        <Sign x={320} y={496} text="Power Automate" width={214} />
      </a>

      {/* บั๊กที่เดินเฝ้าถนน */}
      <g className={styles.bug} aria-hidden="true">
        <path d="M-9 -12 L-15 -23 M9 -12 L15 -23 M-16 2 H-24 M16 2 H24 M-13 10 L-20 16 M13 10 L20 16" />
        <ellipse rx="17" ry="14" />
        <circle cx="-6" cy="-3" r="3" />
        <circle cx="6" cy="-3" r="3" />
      </g>
    </svg>
  );
}
