import {useSyncExternalStore} from "react";

let state = {
  instances: new Map(),
  modPacks: new Map(),
  synced: true,
  permissions: new Set(),
};
const listeners = new Set();
let snapshot = [state.instances, state.synced];
let packSnapshot = [state.modPacks, state.synced];

function notify() {
  snapshot = [state.instances, state.synced];
  packSnapshot = [state.modPacks, state.synced];
  for (const listener of listeners) listener();
}

export function setClusterState({instances = [], modPacks = [], synced = true, permissions = []} = {}) {
  state = {
    instances: new Map(instances.map(row => [row.id, row])),
    modPacks: new Map(modPacks.map(row => [row.id, row])),
    synced,
    permissions: new Set(permissions),
  };
  notify();
}

export function resetClusterState() {
  setClusterState();
}

const subscribe = listener => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useInstances = () => useSyncExternalStore(subscribe, () => snapshot);
export const useModPacks = () => useSyncExternalStore(subscribe, () => packSnapshot);
export const useAccount = () => ({hasPermission: perm => state.permissions.has(perm)});

export function PageLayout({children}) {
  return <main>{children}</main>;
}

export function PageHeader({title}) {
  return <h1>{title}</h1>;
}

export function Link({to, children, ...rest}) {
  return <a href={to} {...rest}>{children}</a>;
}
