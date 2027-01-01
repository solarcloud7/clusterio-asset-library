import {groundColumns, groundRailLayers, profileGap, uniformColumns, type RailProfile} from "@solarcloud7/clusterio-asset-library/rails";

export function savedRail(profile: RailProfile, prototype?: Record<string, unknown>) {
  if (prototype) {
    const pic = groundRailLayers(prototype, {direction: 0, columns1: uniformColumns(1)});
    void pic.layers[0]?.region.left;
  }
  return profileGap(profile) ?? groundColumns(profile, {type: "straight-rail", name: "tram",
    direction: 8, x: -47, y: -47});
}

import {AssetLibrary, pixelDigestV1, serviceParts, type AssetContext, type AssetPack, type ServicePart} from "@solarcloud7/clusterio-asset-library";

async function preview(pack: AssetPack) {
  const snapshot = await pack.snapshot();
  const native = await snapshot.getNativeIcon?.({type: "technology", name: "automation"});
  if (native) {
    const digest: string = native.digest;
    const image = await native.toPNG();
    snapshot.assertCurrent();
    console.log(digest, image.length);
  }
  const result = await snapshot.getIcon({category: "space-location", name: "nauvis"});
  if (!result) return;
  const {width, height, source} = result;
  const digest = pixelDigestV1({width, height, data: await result.toRGBA()});
  const png: Buffer = await result.toPNG();
  snapshot.assertCurrent();
  return {key: snapshot.identity, source, digest, png};
}

export async function connected(context: AssetContext) {
  const connection = await AssetLibrary.connect(context);
  const pack = connection.principal();
  await connection.forInstance(12).snapshot();
  const unsubscribe = pack.onChange(() => console.log("Refresh previews"));
  try {
    await connection.forPack(42).getSignalIcon({type: "virtual", name: "signal-A"});
    await pack.getSignalIcon({type: "asteroid-chunk", name: "metallic-asteroid-chunk"});
    await pack.getSignalIcon({name: "iron-plate", quality: "legendary"});
    const inventory = await pack.getInventory(["item", "quality"] as const);
    for (const {category, type, name, source, digest} of inventory) {
      console.log(category, digest, await pack.getIcon({type, name, source}));
    }
    return await preview(pack);
  } finally {
    unsubscribe();
    await connection.close();
  }
}

export async function offline() {
  const roots = {base: "/game/data/base"};
  const sources = await AssetLibrary.openSources(roots);
  try {
    await sources.getTexture("__base__/graphics/icons/iron-plate.png");
  } finally {
    await sources.close();
  }
  const target = {directory: "./catalog", packId: 42, revision: "example"};
  await AssetLibrary.build({
    ...target, roots, defines: {prototypes: {item: {item: 0}}},
    prototypes: {item: {"iron-plate": {icon: "__base__/graphics/icons/iron-plate.png"}}},
  });
  return preview(await AssetLibrary.openCatalog(target));
}

declare const pack: AssetPack;
// @ts-expect-error A concrete lookup and a category lookup are mutually exclusive.
pack.getIcon({type: "item", category: "item", name: "gear"});
// @ts-expect-error A name alone does not identify a prototype.
pack.getIcon({name: "gear"});
// @ts-expect-error An original texture is not an icon source.
pack.getIcon({type: "item", name: "gear", source: "original"});

export async function service(url: string, token: string) {
  const client = AssetLibrary.connectService({url, token});
  try {
    const [source] = await client.listSources();
    const {files} = await client.listArtwork(source.id, {limit: 10});
    if (files[0]?.width) {
      const {bytes, work} = await client.getSourceOriginal(source.id, files[0]);
      console.log(bytes.length, work?.definitionRuns);
    }
    const stop = client.onChange(({parts, selections}) => {
      const first: ServicePart | undefined = parts.find(part => part === serviceParts[0]);
      if (first && selections?.includes("default")) stop();
      // @ts-expect-error A misspelled part is found before it runs.
      if (parts.includes("dashbord")) stop();
    });
    await client.declare("map", {required: [{kind: "sprite", type: "rail-signal"}]});
    await client.declare("relay", {required: [{kind: "icon", category: "item", capped: true}]});
    // @ts-expect-error Only icons have a size limit.
    await client.declare("map", {required: [{kind: "sprite", type: "rail-signal", capped: true}]});
    // @ts-expect-error Only icons have a size limit.
    await client.declare("map", {required: [{kind: "original", path: "__base__/a.png", capped: true}]});
    const selected = client.forPack("clusterio.default");
    const current = await selected.snapshot();
    const profile = await current.railProfile();
    const choice = savedRail(profile);
    if (!choice || "reason" in choice) throw new Error("Missing measured rail choice");
    const {columns1} = choice;
    const rail = {kind: "sprite", type: "straight-rail", name: "tram"} as const;
    await current.batch([{...rail, state: {direction: 8, columns1}}]);
    await current.getLayers({...rail, state: {direction: 8, columns1: uniformColumns(1)}});
    // @ts-expect-error Explicit columns and the legacy scalar cannot be mixed.
    await current.batch([{...rail, state: {direction: 8, columns1, variation: 1}}]);
    await (await selected.snapshot({capped: true})).getInventory(["technology"]);
    const images = await current.batch([
      {kind: "icon", category: "item", name: "iron-plate"},
      {kind: "sprite", type: "rail-signal", name: "rail-signal",
        state: {elevation: "ground", color: "red", direction: "east"}},
    ]);
    for (const {layers, gaps} of images) {
      for (const layer of layers) console.log(layer.source.sha256, await layer.image.toPNG());
      for (const gap of gaps) console.log(gap.reason);
    }
    await current.assertCurrent();
    // @ts-expect-error Category and type are mutually exclusive in a service request.
    await current.getLayers({category: "entity", type: "rail-signal", name: "rail-signal"});
    // @ts-expect-error A complete family is only valid in a declaration.
    await current.batch([{kind: "icon", category: "item"}]);
  } finally {
    await client.close();
  }
}

import {deckLayers, deckPictures, fenceSections, rampFenceEnd, sampleRailSupport, selectDeck, transitionLayers, transitionPictures, selectTransition,
  type FenceOptions} from "@solarcloud7/clusterio-asset-library/rails/elevated";

export async function elevated(prototype: Record<string, unknown>) {
  const deck = deckPictures("elevated-straight-rail", 0, prototype, (_, col) => [col]);
  const deckL = deckLayers("elevated-straight-rail", 0, prototype);
  const rampL = await transitionLayers("rail-ramp", 0, prototype);
  const selectedDeckL = selectDeck(deckL, "elevated-straight-rail", 0, [true, true], () => false);
  const selectedRampL = selectTransition(rampL, [true, false]);
  void selectedDeckL?.metals[0]?.filename;
  void (selectedRampL && "path" in selectedRampL ? selectedRampL.path[0]?.region.top : undefined);
  const ramp = await transitionPictures("rail-ramp", 0, prototype, ({index}) => [[index], []]);
  const support = sampleRailSupport({data: new Uint8ClampedArray(16), width: 2, height: 2, x: -1, y: -1});
  const rgba: Uint8Array | undefined = support?.data;
  // @ts-expect-error The native offset determines the sample grid and cannot be omitted.
  sampleRailSupport({data: new Uint8Array(16), width: 2, height: 2});
  const view: FenceOptions = {mode: "first-draw", earlier: [true, false]};
  const end: 2 | 4 | undefined = rampFenceEnd([true, true], view);
  // @ts-expect-error A first draw requires earlier visibility at both ends.
  rampFenceEnd([true, true], {mode: "first-draw"});
  return [selectDeck(deck, "elevated-straight-rail", 0, [false, true], () => false),
    selectTransition(ramp, [true, false]), end, selectTransition(ramp, [true, true], view), rgba,
    selectDeck(deck, "elevated-straight-rail", 0, [true, true], () => false, view),
    fenceSections("elevated-straight-rail", 0, [true, true], () => false, view)];
}

import {signalSites, signalAlignment, signalLayers, signalPictures, selectSignal} from "@solarcloud7/clusterio-asset-library/rails/signals";

export async function signal(prototype: Record<string, unknown>) {
  const sites = signalSites([[0, -1, 0, 1], [0, 1, 8, 1]]);
  const table = await signalPictures("rail-chain-signal", prototype, 1, async ({index}) => index);
  const layerTable = await signalLayers("rail-chain-signal", prototype, 1);
  if (!sites) return;
  const {x, y, direction, turn} = sites[0];
  const placement = {x: 1 + x, y: 1 + y, direction, turns: [turn]};
  const alignment = signalAlignment(placement);
  if (!alignment) return;
  void selectSignal(layerTable, {...placement, color: "blue"})?.["elevated-rail-screw"]?.[0]?.[0]?.filename;
  return [alignment.alignmentOffset0, alignment.alignmentIndex0,
    selectSignal(table, {...placement, color: "blue"})?.["elevated-rail-screw"]];
}

import {compositeLayer, createLayerRenderer, factorioBuild, limits, textureSize} from "@solarcloud7/clusterio-asset-library/offline";
import {digest, readPublication} from "@solarcloud7/clusterio-asset-library/provider";

export async function buildTools(log: string, bytes: Buffer, directory: string, prototype: Record<string, unknown>) {
  const build: number | undefined = factorioBuild(log)?.build;
  const {width} = textureSize(bytes);
  const {fingerprint} = await readPublication(directory, {packId: 42, revision: "example"});
  const renderer = await createLayerRenderer({roots: {base: directory}, cacheDirectory: directory, cacheVersion: 1});
  // @ts-expect-error roots and sources are mutually exclusive.
  void createLayerRenderer({roots: {base: directory}, sources: {getTexture: async () => undefined}});
  // @ts-expect-error caching with custom sources requires getSourceDigest.
  void createLayerRenderer({sources: {getTexture: async () => undefined}, cacheDirectory: directory});
  try {
    const selected = entityPicture(prototype);
    const rendered = await renderer.render(selected.layers, {sourcePixelsPerTile: 64, pixelsPerTile: 32});
    if (!("error" in rendered)) {
      compositeLayer(rendered.data, rendered.width, rendered.height, rendered.data, rendered.width, rendered.height, 0, 0);
    }
  } finally {
    await renderer.close();
  }
  return [build, width > limits.item, fingerprint === digest(bytes)];
}

export function detached(context: AssetContext) {
  context.controller.hooks?.shutdown?.detach("example");
}

import type {AssetError, AssetErrorCode} from "@solarcloud7/clusterio-asset-library";

export function explain(error: AssetError) {
  const later: AssetErrorCode[] = ["UNREACHABLE", "TIMEOUT", "SERVICE_UNAVAILABLE"];
  if (error.code === "SELECTION_UNAVAILABLE") return [error.phase, error.reason, error.missing?.length];
  return later.includes(error.code) ? error.cause : error.status;
}

// A double from before a pack had a status still fits.
export const double: AssetPack = {snapshot: async () => { throw new Error("empty"); }, onChange: () => () => {},
  getIcon: async () => undefined, getSignalIcon: async () => undefined, listIcons: async () => [], getInventory: async () => []};
export const why = async (pack: AssetPack) => (await pack.status?.())?.reason;

import {createTestLibrary, type TestIcon} from "@solarcloud7/clusterio-asset-library/testing";

export async function kit() {
  const icon: TestIcon = {type: "tool", name: "science", category: "item", color: [1, 2, 3, 255]};
  const library = createTestLibrary({icons: [icon]});
  library.context.controller.instances.set(20, {config: {get: () => undefined}});
  const connection = await AssetLibrary.connect(library.context);
  library.withdraw({state: "failed", reason: "example"});
  await library.context.controller.hooks.modPacksUpdated.invoke([]);
  await library.stop();
  return [connection, library.plugin.assetLibraryProvider, library.warnings];
}

import {entityDirections, entityPicture, heatPipePictures} from "@solarcloud7/clusterio-asset-library/entities";
import type {LayerStyle} from "@solarcloud7/clusterio-asset-library/pipes";
import {blendForceMask, machineDirections, machinePicture, renderLayers, type ExclusionReason, type GapReason, type MachineOptions} from "@solarcloud7/clusterio-asset-library/machines";

export function machine(prototype: Record<string, unknown>, options: MachineOptions = {flipped: false, enabledVisuals: []}) {
  for (const direction of machineDirections(prototype)) machinePicture(prototype, {direction});
  void entityDirections(prototype);
  entityPicture(prototype, {heatPipePicture: heatPipePictures[0], beltType: "output", sideLoading: true, safe: true});
  entityPicture(prototype, {connections: "all-open"});
  entityPicture(prototype, {pipeSides: {north: true, east: false, south: true, west: false}});
  machinePicture(prototype, {connections: "all-open"});
  machinePicture(prototype, {direction: 2, ghost: true});
  machinePicture(prototype, {connections: {}, fusionDisconnected: true});
  machinePicture(prototype, {heat: {temperature: 15, connected: false}});
  // @ts-expect-error Both observations are required.
  machinePicture(prototype, {heat: {temperature: 15}});
  blendForceMask([0, 0, 0, 1], [0.5, 0, 0, 0.5], [1, 0, 0, 0.5]);
  machinePicture(prototype, {resourceTarget: "inapplicable"});
  // @ts-expect-error Omit unknown targets instead of treating them as absent.
  machinePicture(prototype, {resourceTarget: false});
  const {layers, gaps, excluded, bounds} = machinePicture(prototype, {...options, roles: ["body", "shadow"]});
  if (!bounds || gaps.length) return gaps;
  const reason: GapReason | ExclusionReason = excluded[0].reason;
  if (reason === "shadow" || reason === "connections") return;
  // @ts-expect-error A misspelled reason is found before it runs.
  if (reason === "conections") return;
  // @ts-expect-error So is a misspelled role.
  machinePicture(prototype, {roles: ["shade"]});
  // @ts-expect-error And a misspelled option.
  machinePicture(prototype, {fliped: true});
  // @ts-expect-error A render layer is one of Factorio's.
  if (layers[0].renderLayer === "objects") return;
  const style: LayerStyle = layers[0], between = renderLayers.indexOf(layers[0].renderLayer) < renderLayers.indexOf("item-in-inserter-hand");
  if (between && style.tint[3] < 1) return;
  return layers.map(({role, filename, region, x, y, tint: [red]}) => ({role, filename, region, x: x + bounds.anchorX, y: y + bounds.anchorY, red}));
}

import {drawingOrder, type ConnectionState, type MapPart} from "@solarcloud7/clusterio-asset-library/machines";
export async function besidePipe(prototype: Record<string, unknown>, state: ConnectionState) {
  const {connections = []} = machinePicture(prototype, {direction: 4, connections: {}});
  const states = Object.fromEntries(connections.map(({path, target: [x]}) => [path, x > 0 ? state : "open" as const]));
  const snapshot = await AssetLibrary.connectService({url: "http://localhost", token: "x"}).forPack("default").snapshot();
  const [{layers, gaps}] = await snapshot.getMachines([{type: "storage-tank", name: "storage-tank", options: {connections: states}}]);
  // @ts-expect-error A misspelled state is found before it runs.
  machinePicture(prototype, {connections: {"fluid_box.pipe_connections[0]": "closed"}});
  // @ts-expect-error A query names its type.
  await snapshot.getMachines([{name: "storage-tank"}]);
  if (gaps.some(({reason}) => reason === "unknown-connection")) return;
  const png: Buffer = await layers[0].image.toPNG();
  const pieces = await snapshot.batch(layers.map(({source, region}) =>
    ({kind: "region", path: source.path, sha256: source.sha256, region})));
  if (!pieces[0].gaps.length) await pieces[0].layers[0].image.toPNG();
  const parts: MapPart[] = [...layers.map(layer => ({x: 1, y: 2, layer})), {x: 1, y: 4, layer: {renderLayer: "object"}}];
  // @ts-expect-error The position belongs to the part, not to the layer.
  parts.push({layer: layers[0]});
  return {png, scene: parts.sort(drawingOrder), source: layers[0].source.path};
}

import {naturalPicture, plantPicture, renderPlant, treePicture, type PlantState, type RenderedPlant,
  type NaturalState, type NaturalGapReason, type TreeState,
  type TreeGapReason} from "@solarcloud7/clusterio-asset-library/natural";
export async function deposit(prototype: Record<string, unknown>, state: NaturalState) {
  const picture = naturalPicture(prototype, state);
  if (!picture.complete) {
    const reason: NaturalGapReason = picture.gaps[0].reason;
    return reason;
  }
  // @ts-expect-error Placement is a consumer concern.
  naturalPicture(prototype, {amount: 50, x: 1, y: 2});
  const snapshot = await AssetLibrary.connectService({url: "http://localhost", token: "x"}).principal().snapshot();
  if (!snapshot.getNaturalPictures) return;
  const [answer] = await snapshot.getNaturalPictures([{type: "resource", name: "ore", state}]);
  if (answer.gaps.some(gap => gap.reason === "unverified-effect-phase")) {
    const body = answer.layers.find(layer => layer.role === "body");
    return {body, layered: body?.path === "stages.layers[0]", gaps: answer.gaps};
  }
  if (!answer.complete) return answer.gaps;
  const {region, source, randomizeVisualPosition} = answer.layers[0];
  const pieces = await snapshot.batch([{kind: "region", path: source.path, sha256: source.sha256, region}]);
  return {pieces, randomizeVisualPosition};
}

export async function plantLayers(snapshot: import("@solarcloud7/clusterio-asset-library").ServiceSnapshot,
  sources: import("@solarcloud7/clusterio-asset-library").AssetSources, prototype: Record<string, unknown>, state: PlantState) {
  const selection = plantPicture(prototype, state);
  const local: RenderedPlant = await renderPlant(selection, sources);
  const browser = await renderPlant(selection, input => new Uint8Array(input.region.width * input.region.height * 4));
  // @ts-expect-error No world clock or placement in a plant observation.
  plantPicture(prototype, {tick: 50, x: 1});
  if (!snapshot.getPlantPictures) return local;
  const [result] = await snapshot.getPlantPictures([{type: "plant", name: "sprout", state}]);
  const [part] = result.inputs;
  if (part) {
    const [values] = await snapshot.batch([{kind: "region", path: part.source.path, sha256: part.source.sha256,
      region: part.region, sourcePixels: true}]);
    const sourcePixels: true | undefined = values.layers[0]?.sourcePixels;
    if (!sourcePixels) throw new Error("Missing source channels");
  }
  const remote = await renderPlant(result, snapshot);
  // @ts-expect-error A revision-bound answer needs the corresponding service snapshot.
  await renderPlant(result, sources);
  // @ts-expect-error Plant data maps are not images for direct placement.
  result.inputs[0].image.toPNG();
  const pixels: Uint8Array = remote.layers[0].rgba;
  return {local, browser, remote, pixels};
}

export async function pinnedTree(snapshot: import("@solarcloud7/clusterio-asset-library").ServiceSnapshot, state: TreeState) {
  if (!snapshot.getTreePictures) return;
  const [tree] = await snapshot.getTreePictures([{type: "tree", name: "sapling", state}]);
  if (!tree.complete) return tree.gaps;
  return Promise.all(tree.layers.map(layer => layer.image.toPNG()));
}

export function treeSources(prototype: Record<string, unknown>, state: TreeState) {
  const picture = treePicture(prototype, state);
  const gaps: TreeGapReason[] = picture.gaps.map(gap => gap.reason);
  const leaves = picture.layers.find(layer => layer.part === "leaves");
  // @ts-expect-error Unresolved tree colors must be checked before drawing.
  if (leaves) leaves.tint.map(channel => channel * 255);
  // @ts-expect-error World placement is not tree state.
  treePicture(prototype, {graphicsVariation: 1, x: 0});
  // @ts-expect-error Deposits and trees have different observations.
  treePicture(prototype, {amount: 25});
  return {source: leaves?.region, gaps, excluded: picture.excluded};
}

import {beltFrame, beltParts} from "@solarcloud7/clusterio-asset-library/belts";
import {pipePicture} from "@solarcloud7/clusterio-asset-library/pipes";
async function beltsAndPipes() {
  const snapshot = await AssetLibrary.connectService({url: "http://localhost", token: "x"}).forPack("default").snapshot();
  const [belt] = (await snapshot.getBelts()).rows;
  const {parts, unknown} = beltParts(belt, {direction: 4, shape: "left", frame: beltFrame(belt, {tick: 3, x: 1, y: 2})});
  beltParts(belt, {direction: 12, inputs: 0, outputs: 1, sideFeed: true});
  // @ts-expect-error Feed direction is an observation separate from the count.
  beltParts(belt, {direction: 0, outputs: 1, sideFeed: 1});
  const [{image, region: {left}}] = parts[0].layers, end: "start" | "end" | undefined = unknown[0];
  if (parts[0].role === "body") await image.toPNG();
  const [pipe] = (await snapshot.getPipes()).rows;
  const [layer] = pipe.pictures[pipePicture({north: true, east: false, south: false, west: true})];
  const png: Buffer | undefined = layer.role === "shadow" ? undefined : await layer.image.toPNG();
  // @ts-expect-error A misspelled value is found before it runs.
  if (layer.role === "shade") return;
  // @ts-expect-error A belt leads in one of four directions.
  beltParts(belt, {direction: 2});
  // @ts-expect-error All four sides must be known.
  pipePicture({north: true});
  return {left, end, png};
}

import {rampWheels, vehicleCells, vehiclePicture, type VehicleGapReason, type VehiclePart} from "@solarcloud7/clusterio-asset-library/vehicles";
export function vehicle(prototype: Record<string, unknown>) {
  const wheels = rampWheels(prototype, {orientation: 0.25, slope: 0.1, height: 1});
  const {layers, gaps, bounds} = vehiclePicture(prototype, {orientation: 0.25, slope: 0.1, wheels, elevated: true});
  const reason: VehicleGapReason | undefined = gaps[0]?.reason, part: VehiclePart = layers[0].part;
  if (!bounds || reason === "unsupported-heading" || reason === "missing-graphics") return;
  const style: LayerStyle = layers[0], cell = vehicleCells(prototype).sheets[0].cells[layers[0].picture.index];
  // @ts-expect-error A misspelled part is found before it runs.
  if (part === "wheel") return;
  // @ts-expect-error So is a misspelled reason.
  if (reason === "missing-wheels") return;
  // @ts-expect-error And the option of a machine.
  vehiclePicture(prototype, {direction: 4});
  // @ts-expect-error Both pairs of wheels are needed.
  vehiclePicture(prototype, {wheels: [{slope: 0, height: 0}]});
  return [style.scale, cell.region.left, layers[0].shift[0]];
}

export async function trains() {
  const snapshot = await AssetLibrary.connectService({url: "http://localhost", token: "x"}).forPack("default").snapshot();
  const {rows: [{type, prototype, files, gaps}], gaps: [unread]} = await snapshot.getVehicles();
  const {layers: [layer]} = vehiclePicture(prototype, {orientation: 0.25});
  if (type === "cargo-wagon" || gaps[0].reason === "missing-file") return unread.name;
  // @ts-expect-error A misspelled type is found before it runs.
  if (type === "cargo-waggon") return;
  const png: Buffer = await files[layer.filename].image.toPNG();
  return {png, sha256: files[layer.filename].source.sha256};
}
