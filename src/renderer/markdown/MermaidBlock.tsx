import { useEffect, useState } from "react";
import { useDarkMode } from "./dark-mode.js";
import { svgDataUrl, svgWidth } from "./mermaid-config.js";
import { renderDiagram } from "./mermaid-render.js";

type Drawn =
  | { kind: "loading" }
  | { kind: "ready"; url: string; width: number | null }
  | { kind: "failed"; reason: string };

/** One line for the note under the code. The full error goes to the console. */
function failureReason(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const first = text.split("\n")[0]?.trim() ?? "";
  return first === "" ? "unknown error" : first.slice(0, 200);
}

/** `live` is true while the message is still streaming: the source may be half written, so show it as code. */
export function MermaidBlock({ code, live }: { code: string; live: boolean }) {
  const dark = useDarkMode();
  const [drawn, setDrawn] = useState<Drawn>({ kind: "loading" });

  useEffect(() => {
    if (live) return;
    let cancelled = false;
    setDrawn({ kind: "loading" });
    renderDiagram(code, dark).then(
      (svg) => {
        if (!cancelled) setDrawn({ kind: "ready", url: svgDataUrl(svg), width: svgWidth(svg) });
      },
      (error: unknown) => {
        console.error("Diagram failed to draw:", error);
        if (!cancelled) setDrawn({ kind: "failed", reason: failureReason(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [code, dark, live]);

  if (live || drawn.kind === "failed") {
    return (
      <div className="md-diagram">
        <pre>
          <code>{code}</code>
        </pre>
        {live || drawn.kind !== "failed" ? null : (
          <p className="md-diagram-note">This diagram could not be drawn: {drawn.reason}</p>
        )}
      </div>
    );
  }
  if (drawn.kind === "loading") {
    return <div className="md-diagram md-diagram-note">Drawing diagram…</div>;
  }
  return (
    <div className="md-diagram">
      <img
        src={drawn.url}
        alt="Diagram"
        style={drawn.width === null ? undefined : { width: drawn.width }}
        onError={() => {
          console.error("Diagram image failed to load. The SVG from mermaid is not valid as an image.");
          setDrawn({ kind: "failed", reason: "the image did not load" });
        }}
      />
    </div>
  );
}
