import { Children, isValidElement, memo, useMemo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import { markdownPathFromHref } from "../../shared/local-markdown.js";
import { markdownOptions, mermaidSource } from "./markdown-config.js";
import { MermaidBlock } from "./MermaidBlock.js";
import { useOpenFile, type OpenFile } from "./open-file-context.js";

function textOf(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(textOf).join("");
  return "";
}

// The window refuses navigation and has no open-external command, so an http(s) link is styled text.
// A link to a local markdown file is a button that opens the preview window (D-21).
function makeComponents(live: boolean, openFile: OpenFile | null): Components {
  return {
    a({ href, children }) {
      const target = href === undefined ? null : markdownPathFromHref(href);
      if (target === null || openFile === null) {
        return (
          <span className="md-link" title={href}>
            {children}
          </span>
        );
      }
      return (
        <button type="button" className="md-link" title={`Open ${target}`} onClick={() => openFile(target)}>
          {children}
        </button>
      );
    },
    table({ children }) {
      return (
        <div className="md-table">
          <table>{children}</table>
        </div>
      );
    },
    pre({ children }) {
      const child = Children.toArray(children)[0];
      if (isValidElement<{ className?: string; children?: ReactNode }>(child)) {
        const source = mermaidSource(child.props.className, textOf(child.props.children));
        if (source !== null) return <MermaidBlock code={source} live={live} />;
      }
      return <pre>{children}</pre>;
    },
  };
}

export const Markdown = memo(function Markdown({ text, live = false }: { text: string; live?: boolean }) {
  const openFile = useOpenFile();
  const components = useMemo(() => makeComponents(live, openFile), [live, openFile]);
  return (
    <div className={live ? "md md-live" : "md"}>
      <ReactMarkdown {...markdownOptions} components={{ ...markdownOptions.components, ...components }}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
