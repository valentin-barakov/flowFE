type FlyingBirdProps = {
  flying: boolean;
};

export function FlyingBird(props: FlyingBirdProps) {
  const state = props.flying ? "flying" : "idle";
  return (
    <span className={`bird ${state}`} aria-hidden="true">
      <svg viewBox="0 0 96 72">
        <g className="bird-flight">
          <g className="wing far">
            <path d="M50 38C43 34 32 28 22 24 28 32 36 36 44 38 34 40 26 44 22 48 34 44 44 40 50 38Z" />
          </g>
          <path className="tail" d="M36 40 16 30 22 42 14 52 36 46Z" />
          <ellipse className="bird-body" cx="50" cy="42" rx="18" ry="12" />
          <ellipse className="bird-belly" cx="56" cy="45" rx="10" ry="7" />
          <g className="wing near">
            <path d="M52 40C44 38 30 34 18 32 24 38 34 40 42 41 32 44 22 50 16 54 30 48 42 44 52 40Z" />
          </g>
          <path className="crest" d="M60 24c3-10 12-8 10 2" />
          <circle className="bird-head" cx="66" cy="32" r="10" />
          <path className="beak" d="M74 31 90 35 74 39Z" />
          <g className="bird-eye">
            <circle cx="69" cy="30" r="1.8" />
          </g>
          <circle className="bird-shine" cx="69.7" cy="29.3" r="0.55" />
        </g>
      </svg>
    </span>
  );
}
