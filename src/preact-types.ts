// The app was written against React's type names while aliasing `react` to `preact/compat`,
// which pulled 9 kB of compat shim into a bundle that gets pasted into a console. The runtime
// no longer needs it — these are the same type names mapped onto Preact's own.
import type { FunctionComponent, JSX as PreactJSX } from "preact";

export type FC<P = Record<string, never>> = FunctionComponent<P>;
export type ChangeEvent<T extends EventTarget> = PreactJSX.TargetedEvent<T, Event>;
export type MouseEvent<T extends EventTarget> = PreactJSX.TargetedMouseEvent<T>;
export type CSSProperties = PreactJSX.CSSProperties;
