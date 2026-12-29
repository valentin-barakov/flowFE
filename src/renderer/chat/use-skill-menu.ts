import { useEffect, useState } from "react";
import type { ProviderId } from "../../shared/providers.js";
import type { SkillMenuItem } from "../../shared/skill-command.js";

const NONE: readonly SkillMenuItem[] = [];

/** The skills `/` offers in these chats. Read again each time the menu opens, so a new skill shows without a reload. */
export function useSkillMenu(
  chats: readonly string[],
  provider: ProviderId,
  open: boolean,
): readonly SkillMenuItem[] {
  const names = chats.join("\n");
  const key = `${provider}\n${names}`;
  const [loaded, setLoaded] = useState<{
    key: string;
    skills: readonly SkillMenuItem[];
  }>({ key: "", skills: NONE });
  useEffect(() => {
    if (!open) return;
    let live = true;
    void window.flow
      .invoke("flow:skills.menu", { chats: names === "" ? [] : names.split("\n"), provider })
      .then((result) => {
        if (live)
          setLoaded({ key, skills: result.ok ? result.value.skills : NONE });
      });
    return () => {
      live = false;
    };
  }, [key, names, provider, open]);
  return open && loaded.key === key ? loaded.skills : NONE;
}
