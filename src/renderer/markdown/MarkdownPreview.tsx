// The second window: one markdown file, read through flow:markdown.read, with links to other files.
import { useCallback, useEffect, useReducer, useRef } from "react";
import { Markdown } from "./Markdown.js";
import { OpenFileProvider } from "./open-file-context.js";

type Loaded = { relativePath: string; text: string };

type PreviewState = {
  current: Loaded | null;
  trail: string[];
  error: string | null;
};

type PreviewAction =
  | { type: "show"; current: Loaded; trail: string[] }
  | { type: "fail"; message: string };

function previewReducer(state: PreviewState, action: PreviewAction): PreviewState {
  switch (action.type) {
    case "show":
      return { current: action.current, trail: action.trail, error: null };
    case "fail":
      return { ...state, error: action.message };
  }
}

export function MarkdownPreview({ repo, path }: { repo: string; path: string }) {
  const [state, dispatch] = useReducer(previewReducer, { current: null, trail: [], error: null });
  const stateRef = useRef(state);
  const requestRef = useRef(0);
  const bodyRef = useRef<HTMLDivElement>(null);

  const showFile = useCallback((loaded: Loaded, trail: string[]) => {
    stateRef.current = { current: loaded, trail, error: null };
    dispatch({ type: "show", current: loaded, trail });
  }, []);

  const showError = useCallback((message: string) => {
    stateRef.current = { ...stateRef.current, error: message };
    dispatch({ type: "fail", message });
  }, []);

  const readFile = useCallback((target: string, from: string | null) => {
    return window.flow.invoke("flow:markdown.read", {
      repo,
      path: target,
      ...(from !== null ? { from } : {}),
    });
  }, [repo]);

  useEffect(() => {
    let cancelled = false;
    void window.flow.invoke("flow:settings.get", {}).then((result) => {
      if (cancelled) return;
      const chosen = result.ok ? result.value.theme : "system";
      document.documentElement.style.colorScheme = chosen === "system" ? "light dark" : chosen;
      document.documentElement.dataset.theme = chosen;
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const id = ++requestRef.current;
    void readFile(path, null).then((result) => {
      if (id !== requestRef.current) return;
      if (!result.ok) {
        showError(result.error.message);
        return;
      }
      showFile(result.value, []);
    });
    return () => {
      requestRef.current += 1;
    };
  }, [readFile, path, showError, showFile]);

  useEffect(() => {
    document.title = state.current === null ? "Mango preview" : state.current.relativePath;
    bodyRef.current?.scrollTo({ top: 0 });
  }, [state.current]);

  const handleOpenFile = useCallback(
    (target: string) => {
      const id = ++requestRef.current;
      const open = stateRef.current.current;
      const from = open === null ? null : open.relativePath;
      const trail = stateRef.current.trail;
      void readFile(target, from).then((result) => {
        if (id !== requestRef.current) return;
        if (!result.ok) {
          showError(result.error.message);
          return;
        }
        showFile(result.value, open === null ? trail : [...trail, open.relativePath]);
      });
    },
    [readFile, showError, showFile],
  );

  const handleBack = useCallback(() => {
    const trail = stateRef.current.trail;
    const previous = trail[trail.length - 1];
    if (previous === undefined) return;
    const id = ++requestRef.current;
    void readFile(previous, null).then((result) => {
      if (id !== requestRef.current) return;
      if (!result.ok) {
        showError(result.error.message);
        return;
      }
      showFile(result.value, trail.slice(0, -1));
    });
  }, [readFile, showError, showFile]);

  const shownPath = state.current === null ? path : state.current.relativePath;
  const isLoading = state.current === null && state.error === null;

  return (
    <div className="app preview">
      <div className="stripe" />
      <header className="preview-head">
        <button type="button" className="btn" disabled={state.trail.length === 0} onClick={handleBack}>
          Back
        </button>
        <div className="preview-path" title={shownPath} data-testid="preview-path">
          {shownPath}
        </div>
        {repo === "." ? null : <span className="meta">{repo}</span>}
      </header>
      {state.error !== null ? (
        <p className="notice preview-error" role="alert">
          {state.error}
        </p>
      ) : null}
      <div className="preview-body" ref={bodyRef}>
        {isLoading ? <p className="loading">Opening…</p> : null}
        {state.current === null ? null : (
          <OpenFileProvider markdown={handleOpenFile} code={null}>
            <Markdown text={state.current.text} />
          </OpenFileProvider>
        )}
      </div>
    </div>
  );
}
