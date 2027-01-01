import type {AssetImage, AssetRoots, DefinitionIdentity, ModPin, ResolvedDefinitions} from "../index.js";
import type {LayerRole, Region} from "../pipes/index.js";

// Types marked as internal only describe the functions below. Their names can change.

/** The largest side of a capped icon, by category. */
export const limits: Readonly<Record<string, number>>;
/** @internal Maximum side of a prepared icon, including visible overhang. */
export const maxIconSide: number;

/** Size bound for a capped service query, including navigation artwork. @internal */
export function iconLimit(type: string, category?: string): number | undefined;

/** @internal */
export type Prototypes = Record<string, Record<string, number>>;
/** @internal */
export interface PixelBuffer {width: number; height: number; data: Buffer}

/** @internal */
export interface IconLayer {
  icon: string;
  icon_size?: number;
  scale?: number;
  shift?: readonly [number, number] | {x: number; y: number};
  tint?: Tint;
}
/** @internal */
export interface IconSpec {
  layers: readonly IconLayer[];
  size?: number;
  type?: string;
}
/** @internal */
export type Tint = readonly number[] | {r?: number; g?: number; b?: number; a?: number};
/** @internal */
export interface IconLayout {
  size: number;
  layers: {icon: string; sha256?: string; native: number; region?: Region; side: number; left: number; top: number; tint: number[]}[];
}

/** Icon layers of a raw prototype. `prefix` selects another set, such as `starmap_`. */
export function artwork(prototype: Record<string, any>, prefix?: string, type?: string): IconSpec | undefined;
/** Four channels from 0 to 1. */
export function color(value?: Tint): number[];
/** Draw a square RGBA layer over `output`. */
export function composite(output: PixelBuffer, data: Uint8Array, side: number, left: number, top: number,
  tint: readonly number[]): void;
/** Plan an icon from the shorter side of each source image, without decoding pixels. */
export function layoutIcon(spec: IconSpec, cap: number, sources: readonly {side: number; width?: number; sha256?: string}[]): IconLayout;

/** Whether a folder in an archive belongs to this mod. */
export function isModRoot(root: string, name: string, version?: string): boolean;
/** The mod and the path inside it, from a filename such as `__base__/graphics/icon.png`. */
export function texturePath(ref: string): [mod: string, path: string];
/** Check a complete PNG without decoding its pixels. */
export function textureSize(bytes: Buffer): {width: number; height: number};

/** Prototype types by category, from the client's `runtime-api.json`. */
export function categories(bytes: Buffer, game: string): {prototypes: Prototypes};
/** The version, build and edition on the first line of a Factorio log. */
export function factorioBuild(log: string): {game: string; build: number; full: boolean} | undefined;

/** @internal */
export interface FactorioRuntime {
  build: number;
  edition: "full" | "steam" | "headless";
  checksums: Record<string, string>;
  prototypeChecksum: string;
}
/** @internal */
export type RunFactorio = (binary: string, args: string[], options: {
  cwd: string; timeout: number; env?: Record<string, string>;
}) => Promise<unknown>;
/** Verified inputs of one Factorio run. `prepare` puts the mod files into the private folder. @internal */
export interface RunRequest {
  inputs: {game: string; mods: readonly ModPin[]};
  manifest: readonly {name: string; enabled: boolean}[];
  prepare(directory: string): Promise<{data: string; binary: string}>;
  requireFull?: boolean;
  privateHome?: boolean;
  measured?: (milliseconds: number) => void;
}
/** @internal */
export interface DefinitionRequest extends RunRequest {
  inputs: Pick<DefinitionIdentity,
    "game" | "mods" | "executableSha256" | "runtimeApiSha256" | "scriptsSha256" | "settingsSha256">;
  inputKey: string;
  /** Fail on a cache miss instead of running the game. */
  cacheOnly?: boolean;
  defines: {prototypes: Prototypes};
  schedule?: <T>(run: () => Promise<T>) => Promise<T>;
}

/** What a sprite is for, from its `draw_as_` flags. @internal */
export function layerRole(sprite: object): LayerRole;
/** @internal */
export interface Sheet {x: number; y: number; width: number; height: number}
/** Where the first cell of a sprite is in its file, and the size of each cell. @internal */
export function sheetOf(sprite: object): Sheet;
/** The rectangle of a cell, counted from 0. @internal */
export function sheetCell(sheet: Sheet, index: number, columns: number): Region;

/** Create a map with private inputs and return the verified log. */
export function createVerified(options: {
  request: RunRequest; settings?: Uint8Array; timeoutMs?: number; run?: RunFactorio;
}): Promise<{runtime: FactorioRuntime; log: string}>;
/** Read saved definitions for these exact inputs, or run Factorio once. */
export function resolveVerified(options: {
  directory: string; request: DefinitionRequest; settings?: Uint8Array; timeoutMs?: number; run?: RunFactorio;
}): Promise<ResolvedDefinitions>;
/** Keep private copies of pinned mod archives until `build` ends. */
export function withArchives<Options extends {roots: Readonly<Record<string, string>>; mods: readonly ModPin[]}, Result>(
  options: Options, build: (inputs: Options) => Promise<Result>): Promise<Result>;

export interface RenderableLayer {
  readonly path?: string;
  readonly filename: string;
  readonly region: Region;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly tint?: Tint;
  readonly tintAsOverlay?: boolean;
  readonly blend?: string;
  readonly runtimeTint?: boolean;
  readonly applyTint?: string;
  readonly recipeTint?: string;
  readonly moduleTint?: string;
}

export interface UnresolvedLayerColor {
  readonly path: string;
  readonly color: string;
}

export interface LayerRendererCommonOptions {
  readonly cacheVersion?: string | number | null;
  /** Maximum in-memory decoded RGBA texture cache budget in bytes (default 256 MiB; 0 disables caching). */
  readonly maxDecodedBytes?: number;
}

export type LayerRendererOptions = LayerRendererCommonOptions & (
  | {
    readonly roots: AssetRoots;
    readonly sources?: never;
    readonly cacheDirectory?: string;
    readonly getSourceDigest?: never;
  }
  | {
    readonly roots?: never;
    readonly sources: {getTexture(filename: string): Promise<AssetImage | undefined>};
    readonly cacheDirectory?: undefined;
    readonly getSourceDigest?: (filename: string) => Promise<string | null | undefined> | string | null | undefined;
  }
  | {
    readonly roots?: never;
    readonly sources: {getTexture(filename: string): Promise<AssetImage | undefined>};
    readonly cacheDirectory: string;
    readonly getSourceDigest: (filename: string) => Promise<string | null | undefined> | string | null | undefined;
  }
);

export interface RenderLayersOptions {
  readonly sourcePixelsPerTile?: number;
  readonly pixelsPerTile?: number;
  readonly allowEmpty?: boolean;
}

export interface RenderedLayers {
  readonly width: number;
  readonly height: number;
  readonly data: Buffer;
  readonly opaquePixels: number;
  readonly unresolvedColors: readonly UnresolvedLayerColor[];
  readonly cached: boolean;
}

export interface LayerRenderFailure {
  readonly error: string;
  readonly unresolvedColors: readonly UnresolvedLayerColor[];
}

export interface LayerRendererStats {
  readonly hits: number;
  readonly misses: number;
  readonly rendered: number;
}

export interface LayerRenderer {
  render(layers: readonly RenderableLayer[], options?: RenderLayersOptions): Promise<RenderedLayers | LayerRenderFailure>;
  readonly stats: LayerRendererStats;
  close(): Promise<void>;
}

/** Straight-alpha or additive RGBA compositing of a rectangular source onto a destination buffer. */
export function compositeLayer(
  dst: Uint8Array | Uint8ClampedArray, dstW: number, dstH: number,
  src: Uint8Array | Uint8ClampedArray, srcW: number, srcH: number,
  dx: number, dy: number, tint?: Tint, blend?: string,
): void;

/** Create a reusable offline layer renderer with optional verified content-addressed disk caching. */
export function createLayerRenderer(options: LayerRendererOptions): Promise<LayerRenderer>;
