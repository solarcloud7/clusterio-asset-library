import type {MachineLayer, MachineOptions, MachinePicture} from "../machines/index.js";
import type {PipePicture} from "../pipes/index.js";

/** Schema version for the unified entity picture selector (public export). */
export declare const entityRuleVersion: 1;

export type EntityDirection = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15;

export declare const heatPipePictures: readonly [
  "single", "straight_vertical", "straight_horizontal",
  "corner_right_up", "corner_left_up", "corner_right_down", "corner_left_down",
  "t_up", "t_down", "t_right", "t_left", "cross",
  "ending_up", "ending_down", "ending_right", "ending_left",
];
export type HeatPipePicture = (typeof heatPipePictures)[number];

export interface EntityOptions extends Omit<MachineOptions, "direction"> {
  /** Factorio 16-way direction index (0=N, 4=E, 8=S, 12=W; odd values allowed for 16-way rotated entities). */
  direction?: EntityDirection;
  /** Zero-based variation index for multi-variation static sprites such as walls and heat pipes. */
  variation?: number;
  /** Connection picture key for static pipe prototypes (defaults to "straight_vertical_single"). */
  pipePicture?: PipePicture;
  /** Connected sides for static pipe prototypes (alternative to `pipePicture`). */
  pipeSides?: {north: boolean; east: boolean; south: boolean; west: boolean};
  /** Connection picture key for static heat-pipe prototypes (defaults to "single"). */
  heatPipePicture?: HeatPipePicture;
  /** Underground belt hood direction ("input" default or "output"). */
  beltType?: "input" | "output";
  /** Select side-loading underground belt hood structure when true (defaults to false). */
  sideLoading?: boolean;
  /** Select unarmed `picture_safe` instead of `picture_set` for `land-mine` prototypes (defaults to false). */
  safe?: boolean;
}

/**
 * Determine the canonical direction list to inspect for a prototype.
 * Note: `rail-support` returns 8-way headings (`[0..7]`) for `transitionLayers()`, whereas
 * `entityPicture()` delegates `graphics_set` entities to 4-way headings.
 */
export declare function entityDirections(prototype: Record<string, unknown>): readonly EntityDirection[];

/**
 * Select static idle artwork layers for any resolved Factorio entity prototype.
 * Preserves full declared sprite bounds and shifts and strips both flagged and named shadow layers.
 * Note: `transport-belt` returns body-only frame layers; curved and cap pieces remain in `./belts`.
 * Note: `underground-belt` places the full belt tile beneath the hood structure without pixel-clipping the covered half.
 */
export declare function entityPicture(prototype: Record<string, unknown>, options?: EntityOptions): MachinePicture;

/** The space that these layers take. Use it after leaving out some of them. */
export declare function pictureBounds(layers: readonly Pick<MachineLayer, "x" | "y" | "width" | "height">[]): MachinePicture["bounds"];
