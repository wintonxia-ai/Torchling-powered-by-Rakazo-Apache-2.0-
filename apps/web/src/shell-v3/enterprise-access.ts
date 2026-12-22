import { createContext, useContext } from "react";

// The workspace directory verifies the session and derives admin from the enterprise
// membership. A project owner or a cached account must not inherit these controls.
type Access = {
  uid: string;
  admin: boolean;
  evolutionEnabled?: boolean;
  blockedSpaces?: ReadonlySet<string>;
  blockEvolution?: (space: string) => void;
};
export const EnterpriseAccess = createContext<Access | null>(null);
export function useEnterpriseAdmin(uid?: string | null) {
  const access = useContext(EnterpriseAccess);
  return access?.admin === true && (uid === undefined || access.uid === uid);
}
export function useEvolutionAccess(uid?: string, space?: string) {
  const access = useContext(EnterpriseAccess);
  return (
    useEnterpriseAdmin(uid) &&
    access?.evolutionEnabled === true &&
    (!space || !access.blockedSpaces?.has(space))
  );
}
