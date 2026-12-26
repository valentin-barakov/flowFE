import { useEffect, useState } from "react";
import type { SkillMenuItem } from "../../shared/skill-command.js";

const NONE: readonly SkillMenuItem[] = [];

/** The skills `/` offers in these chats. Read again each time the menu opens, so a new skill shows without a reload. */
export function useSkillMenu(
  chats: readonly string[],
  open: boolean,
): readonly SkillMenuItem[] {
  const key = chats.join("\n");
  const [loaded, setLoaded] = useState<{
    key: string;
    skills: readonly SkillMenuItem[];
  }>({ key: "", skills: NONE });
  useEffect(() => {
    if (!open) return;
    let live = true;
    const names = key === "" ? [] : key.split("\n");
    void window.flow
      .invoke("flow:skills.menu", { chats: names })
      .then((result) => {
        if (live)
          setLoaded({ key, skills: result.ok ? result.value.skills : NONE });
      });
    return () => {
      live = false;
    };
  }, [key, open]);
  return open && loaded.key === key ? loaded.skills : NONE;
}
