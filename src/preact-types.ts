import type { FunctionComponent, JSX as PreactJSX } from "preact";

export type FC<P = Record<string, never>> = FunctionComponent<P>;
export type ChangeEvent<T extends EventTarget> = PreactJSX.TargetedEvent<T, Event>;
export type MouseEvent<T extends EventTarget> = PreactJSX.TargetedMouseEvent<T>;
export type CSSProperties = PreactJSX.CSSProperties;
