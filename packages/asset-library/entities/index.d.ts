import type {MachineLayer, MachineOptions, MachinePicture} from "../machines/index.js";
import type {PipePicture} from "../pipes/index.js";

/** Schema version for the unified entity picture selector. */
export declare const entityRuleVersion: 1;

export type EntityDirection = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15;

export interface EntityOptions extends Omit<MachineOptions, "direction"> {
  /** Factorio 16-way direction index (0=N, 4=E, 8=S, 12=W; odd values allowed for 16-way rotated entities). */
  direction?: EntityDirection;
  /** Zero-based variation index for multi-variation static sprites such as walls. */
  variation?: number;
  /** Connection picture key for static pipe prototypes (defaults to "straight_vertical_single"). */
  pipePicture?: PipePicture;
}

/** Determine the canonical direction list to inspect for a prototype. */
export declare function entityDirections(prototype: Record<string, unknown>): readonly EntityDirection[];

/**
 * Select static idle artwork layers for any resolved Factorio entity prototype.
 * Preserves full declared sprite bounds and shifts and strips both flagged and named shadow layers.
 */
export declare function entityPicture(prototype: Record<string, unknown>, options?: EntityOptions): MachinePicture;

/** The space that these layers take. Use it after leaving out some of them. */
export declare function pictureBounds(layers: readonly Pick<MachineLayer, "x" | "y" | "width" | "height">[]): MachinePicture["bounds"];
