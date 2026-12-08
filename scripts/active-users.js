/**
 * active-users.js
 * Syncs currently connected Foundry user IDs to storage/active-<worldId>.json
 * as a secondary fallback for the login screen when GMs are online.
 */

const MODULE_ID = "custom-login";
const STORAGE_PATH = `modules/${MODULE_ID}/storage`;
const FP = () => foundry.applications.apps.FilePicker.implementation;

function getActiveFileName(worldId) {
  return `active-${worldId}.json`;
}

async function uploadActiveUsersSnapshot() {
  if (!game.user?.isGM || !game.world?.id) return;
  const activeGM = game.users.activeGM;
  if (activeGM && activeGM.id !== game.user.id) return;

  const payload = {
    updatedAt: Date.now(),
    activeUserIds: game.users.filter(u => u.active).map(u => u.id)
  };
  const json = JSON.stringify(payload);
  const fileName = getActiveFileName(game.world.id);
  const file = new File([new Blob([json], { type: "application/json" })], fileName, {
    type: "application/json"
  });

  try {
    try {
      await FP().createDirectory("data", STORAGE_PATH);
    } catch (err) {
      if (!err.message?.includes("EEXIST") && !err.message?.includes("already exists")) {
        console.warn(`${MODULE_ID} | active-users createDirectory warning:`, err.message);
      }
    }
    await FP().upload("data", STORAGE_PATH, file, { notify: false });
  } catch (err) {
    console.warn(`${MODULE_ID} | Could not sync active users snapshot:`, err?.message || err);
  }
}

/**
 * Registers GM-only hooks and heartbeat to keep storage/active-<worldId>.json up to date.
 * @returns {void}
 */
export function registerActiveUsersSync() {
  let debounceTimer = null;
  let heartbeatTimer = null;

  const scheduleSync = () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      uploadActiveUsersSnapshot();
    }, 400);
  };

  Hooks.once("ready", () => {
    if (!game.user?.isGM) return;
    uploadActiveUsersSnapshot();
    Hooks.on("userConnected", scheduleSync);
    if (!heartbeatTimer) {
      heartbeatTimer = setInterval(uploadActiveUsersSnapshot, 45000);
    }
  });
}
