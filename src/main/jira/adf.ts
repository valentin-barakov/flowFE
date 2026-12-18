// Atlassian Document Format to markdown, for the Implement prompt. Pure. Main process only.
type Mark = { type?: string; attrs?: Record<string, unknown> };
type AdfNode = { type?: string; text?: string; content?: unknown[]; attrs?: Record<string, unknown>; marks?: Mark[] };

const MAX_DEPTH = 20;

function isNode(value: unknown): value is AdfNode {
  return typeof value === "object" && value !== null;
}

function kids(node: AdfNode): AdfNode[] {
  return Array.isArray(node.content) ? node.content.filter(isNode) : [];
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function marked(text: string, marks: readonly Mark[]): string {
  let out = text;
  for (const mark of marks) {
    if (mark.type === "code") out = `\`${out}\``;
    else if (mark.type === "strong") out = `**${out}**`;
    else if (mark.type === "em") out = `*${out}*`;
    else if (mark.type === "strike") out = `~~${out}~~`;
    else if (mark.type === "link" && typeof mark.attrs?.href === "string") out = `[${out}](${mark.attrs.href})`;
  }
  return out;
}

function inline(node: AdfNode, depth: number): string {
  if (depth > MAX_DEPTH) return "";
  switch (node.type) {
    case "text":
      return marked(node.text ?? "", node.marks ?? []);
    case "hardBreak":
      return "\n";
    case "mention":
      return str(node.attrs?.text) || "@someone";
    case "emoji":
      return str(node.attrs?.text) || str(node.attrs?.shortName);
    case "inlineCard":
      return str(node.attrs?.url);
    case "status":
      return `[${str(node.attrs?.text)}]`;
    default:
      return kids(node)
        .map((child) => inline(child, depth + 1))
        .join("");
  }
}

function children(node: AdfNode, depth: number): string {
  return kids(node)
    .map((child) => block(child, depth + 1))
    .filter((text) => text !== "")
    .join("\n\n");
}

function list(node: AdfNode, depth: number, marker: (index: number) => string): string {
  return kids(node)
    .map((item, index) => {
      const lines = children(item, depth + 1).split("\n");
      return `${marker(index)}${lines[0] ?? ""}${lines
        .slice(1)
        .map((line) => `\n  ${line}`)
        .join("")}`;
    })
    .join("\n");
}

function table(node: AdfNode, depth: number): string {
  const rows = kids(node).map((row) =>
    kids(row).map((cell) => children(cell, depth + 1).replace(/\s*\n+\s*/g, " ")),
  );
  if (rows.length === 0) return "";
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const head = rows[0] ?? [];
  return [line(head), line(head.map(() => "---")), ...rows.slice(1).map(line)].join("\n");
}

function block(node: AdfNode, depth: number): string {
  if (depth > MAX_DEPTH) return "";
  switch (node.type) {
    case "paragraph":
      return kids(node)
        .map((child) => inline(child, depth + 1))
        .join("");
    case "heading": {
      const level = Math.min(Math.max(Number(node.attrs?.level) || 1, 1), 6);
      return `${"#".repeat(level)} ${kids(node)
        .map((child) => inline(child, depth + 1))
        .join("")}`;
    }
    case "bulletList":
      return list(node, depth, () => "- ");
    case "orderedList":
      return list(node, depth, (index) => `${index + 1}. `);
    case "codeBlock":
      return `\`\`\`${str(node.attrs?.language)}\n${kids(node)
        .map((child) => inline(child, depth + 1))
        .join("")}\n\`\`\``;
    case "blockquote":
      return children(node, depth)
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n");
    case "rule":
      return "---";
    case "table":
      return table(node, depth);
    case "mediaSingle":
    case "mediaGroup":
      return "[attachment]";
    default:
      return children(node, depth);
  }
}

/** Markdown for an ADF document. Anything that is not a document gives an empty string. */
export function adfToMarkdown(doc: unknown): string {
  if (!isNode(doc)) return "";
  return block(doc, 0).replace(/\n{3,}/g, "\n\n").trim();
}
