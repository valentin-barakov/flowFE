// A remark plugin. A bare path to a markdown file (D-21) or a code file (D-22) in text, and an inline
// code span that is exactly such a path, become link nodes. Fenced code, existing links, and link
// text are left alone. The link `url` carries any `:line:col`, so the renderer can recover it.
import { parseCodePath, splitLocalCode } from "../../shared/local-code.js";
import { isLocalMarkdownPath, splitLocalMarkdown } from "../../shared/local-markdown.js";

type MdNode = { type: string; value?: string; url?: string; children?: MdNode[] };

function linkTo(url: string, children: MdNode[]): MdNode {
  return { type: "link", url, children };
}

function textNode(value: string): MdNode {
  return { type: "text", value };
}

// A markdown path never ends in a code extension, and a code path never ends in `.md`, so the two
// grammars are disjoint: split a text node on markdown paths first, then on code paths in the rest.
function splitFileRefs(value: string): MdNode[] {
  const out: MdNode[] = [];
  for (const part of splitLocalMarkdown(value)) {
    if (part.kind === "path") {
      out.push(linkTo(part.value, [textNode(part.value)]));
      continue;
    }
    for (const codePart of splitLocalCode(part.value)) {
      out.push(codePart.kind === "code" ? linkTo(codePart.value, [textNode(codePart.value)]) : textNode(codePart.value));
    }
  }
  return out;
}

function rewrite(node: MdNode): void {
  const children = node.children;
  if (children === undefined) return;
  const next: MdNode[] = [];
  for (const child of children) {
    if (child.type === "text" && child.value !== undefined) {
      const parts = splitFileRefs(child.value);
      if (!parts.some((part) => part.type === "link")) {
        next.push(child);
        continue;
      }
      next.push(...parts);
      continue;
    }
    if (child.type === "inlineCode" && child.value !== undefined) {
      if (isLocalMarkdownPath(child.value) || parseCodePath(child.value) !== null) {
        next.push(linkTo(child.value, [child]));
        continue;
      }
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
