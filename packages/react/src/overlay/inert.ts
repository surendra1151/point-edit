import { version } from "react";

/**
 * Spread on a copy of the app's parts, so Tab and clicks pass over it. React 19 knows `inert` and
 * takes a boolean (it drops ""); React 18 passes on only the string, as the attribute's value.
 */
export const INERT: object = { inert: Number.parseInt(version, 10) >= 19 ? true : "" };
