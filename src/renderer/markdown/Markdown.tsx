import { Children, isValidElement, memo, useMemo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import { codeRefFromHref } from "../../shared/local-code.js";
import { markdownPathFromHref } from "../../shared/local-markdown.js";
import { markdownOptions, mermaidSource } from "./markdown-config.js";
import { MermaidBlock } from "./MermaidBlock.js";
import { useOpenFileHandlers, type OpenFileHandlers } from "./open-file-context.js";

function textOf(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(textOf).join("");
  return "";
}

// The window refuses navigation and has no open-external command, so an http(s) link is styled text.
// A link to a local markdown file opens the preview window (D-21); a link to a local code file opens
// Cursor at its line (D-22). Every other link stays a dotted span.
function makeComponents(live: boolean, handlers: OpenFileHandlers): Components {
  return {
    a({ href, children }) {
      const mdPath = href === undefined ? null : markdownPathFromHref(href);
      if (mdPath !== null && handlers.markdown !== null) {
        const openMarkdown = handlers.markdown;
        return (
          <button type="button" className="md-link" title={`Open ${mdPath}`} onClick={() => openMarkdown(mdPath)}>
            {children}
          </button>
        );
      }
      const codeRef = href === undefined ? null : codeRefFromHref(href);
      if (codeRef !== null && handlers.code !== null) {
        const openCode = handlers.code;
        const label = codeRef.line === undefined ? codeRef.path : `${codeRef.path}:${codeRef.line}`;
        return (
          <button type="button" className="md-link" title={`Open ${label} in Cursor`} onClick={() => openCode(codeRef)}>
            {children}
          </button>
        );
      }
      return (
        <span className="md-link" title={href}>
          {children}
        </span>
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
  const handlers = useOpenFileHandlers();
  const components = useMemo(() => makeComponents(live, handlers), [live, handlers]);
  return (
    <div className={live ? "md md-live" : "md"}>
      <ReactMarkdown {...markdownOptions} components={{ ...markdownOptions.components, ...components }}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
