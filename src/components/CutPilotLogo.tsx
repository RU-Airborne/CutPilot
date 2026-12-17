import cutPilot from '../../assets/icon.png';

// The laser follows the airframe outline from the nozzle to the tail spark.
const cutPath = `
  M0 409 V194 L-18 197 L-149 172 Q-155 150 -151 130
  Q-150 125 -146 125 L-11 102 L-43 -124 L-309 -129 L-444 -150
  Q-475 -239 -434 -241 L-47 -261 V-357 Q-45 -429 -10 -470 Q0 -486 10 -470
  Q45 -429 47 -357 V-261 L434 -241 Q475 -239 444 -150 L309 -129 L43 -124
  L11 102 L146 125 Q150 125 151 130 Q155 150 149 172 L18 197 L0 194 V281
`;

export function CutPilotLogo({ className }: { className: string }) {
  return (
    <span className={`cutpilot-logo ${className}`} aria-hidden="true">
      <img src={cutPilot} alt="" draggable={false} />
      <svg
        className="logo-laser"
        viewBox="0 0 1500 1500"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <g transform="translate(750.5 750.5) rotate(45)">
          <path className="laser-glow" pathLength="100" d={cutPath} />
          <path className="laser-trail" pathLength="100" d={cutPath} />
          <path className="laser-tip" pathLength="100" d={cutPath} />
        </g>
      </svg>
    </span>
  );
}
