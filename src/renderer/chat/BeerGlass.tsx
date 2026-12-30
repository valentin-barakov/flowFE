import { remainingFraction, remainingPercent } from "../../shared/context.js";

type BeerGlassProps = {
  inputTokens: number | null;
  /** Null means the default window. */
  windowTokens: number | null;
};

const INNER_TOP = 18;
const INNER_BOTTOM = 56;
const INNER_HEIGHT = INNER_BOTTOM - INNER_TOP;

export function BeerGlass(props: BeerGlassProps) {
  const remaining = remainingFraction(props.inputTokens, props.windowTokens ?? undefined);
  const percent = remainingPercent(props.inputTokens, props.windowTokens ?? undefined);
  const label = `${percent}% of context remaining`;
  const liquidHeight = INNER_HEIGHT * remaining;
  const liquidY = INNER_BOTTOM - liquidHeight;
  const showFoam = remaining > 0.04;

  return (
    <div className="beer" title={`${label}. Estimated while the reply runs.`}>
      <svg className="beer-glass" viewBox="0 10 72 58" role="img" aria-label={label}>
        <defs>
          <clipPath id="beer-glass-clip">
            <path d="M19 18 H41 V54 Q41 57 35 57 H25 Q19 57 19 54 Z" />
          </clipPath>
          <clipPath id="beer-foam-clip">
            <path d="M14 10 H46 V54 Q46 57 35 57 H25 Q14 57 14 54 Z" />
          </clipPath>
        </defs>
        <path className="beer-body" d="M15 15 V52 Q15 60 22 60 H38 Q45 60 45 52 V15" />
        <path className="beer-handle" d="M45 24 C64 24 66 52 45 50" />
        <g clipPath="url(#beer-glass-clip)">
          <rect className="beer-liquid" x="17" y={liquidY} width="26" height={liquidHeight} />
        </g>
        {showFoam ? (
          <g className="beer-foam" clipPath="url(#beer-foam-clip)">
            <ellipse cx="30" cy={liquidY - 2.8} rx="13" ry="4.6" />
            <circle cx="22" cy={liquidY - 4.4} r="2.2" />
            <circle cx="30" cy={liquidY - 5.4} r="2.8" />
            <circle cx="37" cy={liquidY - 4} r="2" />
          </g>
        ) : null}
      </svg>
      <span className="beer-percent" aria-hidden="true">
        {percent}%
      </span>
    </div>
  );
}
