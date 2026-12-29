// Wires the session, the chat commands, and setup, then paints the screen.
import { useReducer, useRef, useState } from "react";
import { AppScreen } from "./app/AppScreen.js";
import { useChat } from "./app/use-chat.js";
import { useSession } from "./app/use-session.js";
import { useSetup } from "./app/use-setup.js";
import { chatAgent } from "./chat/chat-agent.js";
import { initialState, reducer, screenOf, type AppState, type Screen } from "./state.js";

export function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [pending, setPending] = useState(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const screen = screenOf(state);
  const session = useSession({ dispatch, stateRef, screen });
  const setup = useSetup({
    dispatch,
    stateRef,
    setPending,
    modelsScreen: modelsScreenFor(screen, state),
    keys: state.settings?.keys ?? null,
    provider: state.settings?.provider ?? "cursor",
    otherNeeded: otherAgentShown(modelsScreenFor(screen, state), state),
    theme: state.settings?.theme,
    session,
  });
  const chat = useChat({ dispatch, state, stateRef, setPending, session });
  return <AppScreen state={state} pending={pending} dispatch={dispatch} session={session} setup={setup} chat={chat} />;
}

// A Jira, ClickUp, GitHub, or Agents pane covers the screen underneath. The model list follows that screen, so opening one does not refetch. Agents loads its own list.
function modelsScreenFor(screen: Screen, state: AppState): Screen {
  if (
    screen !== "jira" &&
    screen !== "clickup" &&
    screen !== "githubPrs" &&
    screen !== "githubProjects" &&
    screen !== "customAgents"
  )
    return screen;
  if (state.instructionsOpen && state.view.kind === "repo") return "instructions";
  if (state.view.kind === "home") return "home";
  return "chat";
}

/** Whether the model list of the agent that is not the Setup agent is on screen. */
function otherAgentShown(screen: Screen, state: AppState): boolean {
  if (screen === "setup") return true;
  if (screen !== "chat" || state.settings === null || state.view.kind !== "repo") return false;
  const name = state.view.repo;
  const row = state.repos.find((item) => item.name === name);
  return chatAgent(row, state.chats[name]?.providerChoice ?? null, state.settings).provider !== state.settings.provider;
}
