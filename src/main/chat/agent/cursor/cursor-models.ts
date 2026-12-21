// The Cursor model catalog: ids, labels, and the variant parameters a chosen id means.
import { Cursor, type ModelListItem, type ModelSelection } from "@cursor/sdk";
import { translate } from "./cursor-stream.js";

/** One catalog cache per agent service. The key is part of the cache, so a new key reloads it. */
export function createModelCatalog() {
  let catalogKey = "";
  let catalogModels: ModelListItem[] = [];

  async function loadCatalog(
    apiKey: string,
  ): Promise<readonly ModelListItem[]> {
    if (catalogKey === apiKey && catalogModels.length > 0) return catalogModels;
    const models = await Cursor.models.list({ apiKey });
    catalogKey = apiKey;
    catalogModels = models;
    return models;
  }

  async function selectionFor(
    apiKey: string,
    modelId: string,
  ): Promise<ModelSelection> {
    try {
      return modelSelection(modelId, await loadCatalog(apiKey));
    } catch (error) {
      throw translate(error, apiKey);
    }
  }

  async function listModels(
    apiKey: string,
  ): Promise<{ id: string; label: string }[]> {
    try {
      return listedModels(await loadCatalog(apiKey));
    } catch (error) {
      throw translate(error, apiKey);
    }
  }

  return { selectionFor, listModels };
}

/** A catalog id stays `{ id }`. `<id>-<value>` is that model's variant, sent as the catalog id plus its parameters. */
export function modelSelection(
  modelId: string,
  models: readonly ModelListItem[],
): ModelSelection {
  if (models.some((model) => model.id === modelId)) return { id: modelId };
  for (const model of models) {
    const variant = model.variants?.find(
      (item) => variantChoiceId(model.id, item.params) === modelId,
    );
    if (variant) return { id: model.id, params: variant.params };
    if (model.aliases?.includes(modelId)) return { id: model.id };
  }
  return { id: modelId };
}

/** Catalog ids, plus one row per single-parameter variant (`<id>-<value>`), plus any other alias. */
export function listedModels(
  models: readonly ModelListItem[],
): { id: string; label: string }[] {
  const seen = new Set<string>();
  const listed: { id: string; label: string }[] = [];
  const add = (id: string, label: string) => {
    if (id === "" || seen.has(id)) return;
    seen.add(id);
    listed.push({ id, label: label.trim() === "" ? id : label.trim() });
  };
  for (const model of models) {
    const name =
      model.displayName.trim() === "" ? model.id : model.displayName.trim();
    add(model.id, name);
    for (const variant of model.variants ?? []) {
      if (variant.isDefault) continue;
      const choiceId = variantChoiceId(model.id, variant.params);
      if (choiceId === null) continue;
      const variantName = variant.displayName.trim();
      add(
        choiceId,
        variantName === "" || name.includes(variantName)
          ? name
          : `${name} (${variantName})`,
      );
    }
    for (const alias of model.aliases ?? []) add(alias, alias);
  }
  listed.sort((a, b) => a.label.localeCompare(b.label));
  return listed;
}

function variantChoiceId(
  modelId: string,
  params: readonly { value: string }[],
): string | null {
  if (params.length !== 1) return null;
  const value = params[0]?.value ?? "";
  if (!/^[A-Za-z0-9._-]+$/.test(value)) return null;
  const choice = `${modelId}-${value}`;
  return choice === modelId ? null : choice;
}
