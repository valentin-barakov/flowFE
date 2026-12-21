// The one place that knows every provider. index.ts builds this and hands functions to the manager.
import { unavailableProviderMessage, type ProviderId } from "../../../shared/providers.js";
import {
  QUESTION_CANCELLED,
  QuestionRejected,
} from "../../../shared/questions.js";
import { createCursorAgentService } from "./cursor/cursor-agent-service.js";
import { AgentCallError } from "./errors.js";
import type { AgentHooks, AgentService } from "./types.js";

export type AgentFactories = Record<
  ProviderId,
  (hooks: AgentHooks) => AgentService
>;

/**
 * An agent service for a provider whose adapter is not in this build. Every call that would reach the
 * provider fails with `message`, as an AgentCallError the session already knows how to show.
 */
export function createUnavailableAgentService(message: string): AgentService {
  const failure = (): AgentCallError =>
    new AgentCallError("agent_error", message, false);
  return {
    prepare() {},
    async listModels() {
      throw failure();
    },
    async ensure() {
      throw failure();
    },
    async beginSend() {
      throw failure();
    },
    async cancel() {},
    async dispose() {},
  };
}

const FACTORIES: AgentFactories = {
  cursor: createCursorAgentService,
  claude: () => createUnavailableAgentService(unavailableProviderMessage("claude")),
};

const NO_QUESTIONS: AgentHooks = {
  ask: () =>
    Promise.reject(new QuestionRejected("cancelled", QUESTION_CANCELLED)),
};

/** `factories` is a parameter so a check can register a fake provider. index.ts passes nothing. */
export function createProviderRegistry(factories: AgentFactories = FACTORIES) {
  const catalogs = new Map<ProviderId, AgentService>();

  function create(provider: ProviderId, hooks: AgentHooks): AgentService {
    return factories[provider](hooks);
  }

  /** One service per provider that only lists models, so its catalog cache lives as long as the app. */
  function listModels(
    provider: ProviderId,
    apiKey: string,
  ): Promise<{ id: string; label: string }[]> {
    let service = catalogs.get(provider);
    if (service === undefined) {
      service = create(provider, NO_QUESTIONS);
      catalogs.set(provider, service);
    }
    return service.listModels(apiKey);
  }

  return { create, listModels };
}
