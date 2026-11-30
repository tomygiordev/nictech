import { createContext, useContext, useId, useLayoutEffect } from "react";

export const SetupStepGuardContext = createContext<Set<string> | null>(null);

export function useSetupStepGuard(blocked: boolean): void {
  const pending = useContext(SetupStepGuardContext);
  const id = useId();
  useLayoutEffect(() => {
    if (!pending || !blocked) return;
    pending.add(id);
    return () => { pending.delete(id); };
  }, [blocked, id, pending]);
}
