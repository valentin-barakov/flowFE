import { ImplementSettings } from "../implement/ImplementSettings.js";
import type { DrawerContent } from "../state.js";
import { Drawer } from "./Drawer.js";

type DrawerHostProps = {
  drawer: DrawerContent;
  onClose: () => void;
  /** The open drawer reports whether it has unsaved edits. */
  onDirty: (dirty: boolean) => void;
};

export function DrawerHost({ drawer, onClose, onDirty }: DrawerHostProps) {
  switch (drawer.kind) {
    case "implement":
      return (
        <Drawer title="Implement settings" onClose={onClose}>
          <ImplementSettings onDirty={onDirty} />
        </Drawer>
      );
  }
}
