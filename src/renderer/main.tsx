import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import { MarkdownPreview } from "./markdown/MarkdownPreview.js";
import { previewTarget } from "./markdown/preview-target.js";
import "./styles.css";

const container = document.getElementById("root");
if (container === null) throw new Error("Missing #root element");
// The preview window loads this same page with ?view=markdown. The app window has no query.
const target = previewTarget(window.location.search);
createRoot(container).render(
  <StrictMode>{target === null ? <App /> : <MarkdownPreview repo={target.repo} path={target.path} />}</StrictMode>,
);
