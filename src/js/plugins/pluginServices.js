import { isServiceKey } from "/js/plugins/pluginPermissions.js";

const SERVICE_TIMEOUT_MS = 15_000;

// The bridge owns live instances. Keep registrations tied to those instances,
// so an initializing, failed or replaced worker can never answer a request.
export function setupPluginServices(bridge, permissionsManager) {
  const handlers = new WeakMap();

  bridge.addRegistrationTarget("service", (provider, { name, handlerId }) => {
    const declared = provider.manifest.services;
    if (
      !Array.isArray(declared) ||
      typeof name !== "string" ||
      !isServiceKey(`${provider.pluginId.replace(/__LOCAL$/, "")}/${name}`) ||
      !declared.includes(name) ||
      !Number.isSafeInteger(handlerId) ||
      handlerId < 0 ||
      handlers.get(provider)?.has(name)
    ) {
      console.warn(
        `[plugins] Invalid or duplicate service from "${provider.pluginId}"`,
      );
      return;
    }
    if (!handlers.has(provider)) handlers.set(provider, new Map());
    handlers.get(provider).set(name, handlerId);
    return () => handlers.get(provider).delete(name);
  });

  function resolve(caller, key) {
    if (caller.unloaded || !isServiceKey(key)) return null;

    const [id, name] = key.split("/");
    // Development builds use the same manifests with a local id suffix.
    const local = caller.pluginId.endsWith("__LOCAL");
    const provider = bridge.getInstance(local ? id + "__LOCAL" : id);
    if (!provider || (!local && !provider.repo)) return null;
    const grant = permissionsManager.getStoredPermissions(caller.pluginId);
    if (!grant.allowsService(key, local ? null : provider.repo)) return null;
    const handlerId = handlers.get(provider)?.get(name);
    if (handlerId == null) return null;
    return { provider, handlerId };
  }

  bridge.addHostMethod(
    "hasService",
    (caller, key) => resolve(caller, key) !== null,
  );
  bridge.addHostMethod("callService", (caller, key, params) => {
    const service = resolve(caller, key);
    if (!service) throw new Error("Plugin service unavailable");
    return service.provider.callWithTimeout(
      SERVICE_TIMEOUT_MS,
      service.handlerId,
      params,
      { callerId: caller.pluginId },
    );
  });
}
