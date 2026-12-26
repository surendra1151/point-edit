import { useEffect, useState, type ComponentType, type ReactNode } from "react";

/**
 * A component in its own chunk, like React's `lazy`, but loaded into state
 * instead of suspending. React finishes a suspended part when it has time to
 * spare, and an app that redraws all the time never leaves it any: Dev Mode
 * would never open. State updates always get their turn.
 */
export function later<P extends object>(load: () => Promise<{ default: ComponentType<P> }>, waiting: ReactNode = null): ComponentType<P> {
  let ready: ComponentType<P> | undefined;
  return function Later(props: P) {
    const [Loaded, setLoaded] = useState<ComponentType<P> | undefined>(() => ready);
    const [failed, setFailed] = useState<{ error: unknown } | null>(null);
    useEffect(() => {
      if (Loaded) return;
      let live = true;
      load().then(
        (m) => {
          ready = m.default;
          if (live) setLoaded(() => m.default);
        },
        (error: unknown) => live && setFailed({ error }),
      );
      return () => {
        live = false;
      };
    }, [Loaded]);
    // For the error boundary around Dev Mode.
    if (failed) throw failed.error;
    return Loaded ? <Loaded {...props} /> : waiting;
  };
}
