// A remark plugin. A bare path to a markdown file in text, and an inline code span that is exactly such
// a path, become link nodes. Fenced code, existing links, and link text are left alone.
import { isLocalMarkdownPath, splitLocalMarkdown } from "../../shared/local-markdown.js";

type MdNode = { type: string; value?: string; url?: string; children?: MdNode[] };

function linkTo(path: string, children: MdNode[]): MdNode {
  return { type: "link", url: path, children };
}

function rewrite(node: MdNode): void {
  const children = node.children;
  if (children === undefined) return;
  const next: MdNode[] = [];
  for (const child of children) {
    if (child.type === "text" && child.value !== undefined) {
      const parts = splitLocalMarkdown(child.value);
      if (parts.length === 0 || (parts.length === 1 && parts[0]?.kind === "text")) {
        next.push(child);
        continue;
      }
      for (const part of parts) {
        const text: MdNode = { type: "text", value: part.value };
        next.push(part.kind === "path" ? linkTo(part.value, [text]) : text);
      }
      continue;
    }
    if (child.type === "inlineCode" && child.value !== undefined && isLocalMarkdownPath(child.value)) {
      next.push(linkTo(child.value, [child]));
      continue;
    }
    if (child.type !== "link" && child.type !== "linkReference") rewrite(child);
    next.push(child);
  }
  node.children = next;
}

export function remarkLocalFiles() {
  return (tree: unknown): void => {
    rewrite(tree as MdNode);
  };
}
