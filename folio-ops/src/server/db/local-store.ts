import type { OpsStore } from "../../contracts/ops-types";
import { metrics } from "./metrics";
import { getPack, listPacks, saveDraft, updatePacks } from "./packs";
import { acquireSession, finishSession } from "./sessions";

export const localStore: OpsStore = {
  list: listPacks,
  get: getPack,
  saveDraft,
  update: updatePacks,
  metrics,
  acquireSession,
  finishSession,
};
