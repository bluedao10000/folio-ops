import type { OpsStore } from "../../contracts/ops-types";
import { confirm, preview } from "./approvals";
import { scan } from "./copyright";
import { metrics } from "./metrics";
import { getPack, listLicenses, listPacks, saveDraft } from "./packs";

export { acceptCopyrightCallback, resumeCopyrightScans } from "./copyright";
export { syncPlayerMetrics } from "./metrics";
export { todayReleases } from "./releases";
export { objects } from "./objects";
export { migrate, pool } from "./postgres";

export const store: OpsStore = {
  list: listPacks,
  listLicenses,
  get: getPack,
  saveDraft,
  preview,
  confirm,
  scan,
  metrics,
};
