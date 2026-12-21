import type { ReactNode } from "react";
import { createContext } from "react";
import type { OrgStructureResponse } from "./api";
import type { OrgTab } from "./OrgWorkspace";

export const OrgNavigation = createContext<{
  tab: OrgTab;
  team?: string;
  node?: string;
  selectNode?: (id?: string) => void;
  openBot?: (bot: string, team?: string) => void;
  tools?: (selection: string, structure: OrgStructureResponse) => ReactNode;
}>({ tab: "enterprise" });
