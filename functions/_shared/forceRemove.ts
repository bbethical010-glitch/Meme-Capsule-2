import type { Env } from "./d1r2";
import { purgeMeme } from "./corpus";

export class PurgeR2Error extends Error {}

/** Complete, idempotent purge used by every manual and automatic removal path. */
export async function hardRemoveMeme(
  env: Env,
  memeId: string,
  reason: string,
  removedBy: string = "system-consensus",
  removedByName: string = "Consensus Engine"
): Promise<{ success: boolean; r2_deleted: number; cleanupPending?: boolean }> {
  // Authoritative full purge through purgeMeme (transactional receipt and recoverable storage cleanup)
  return purgeMeme(env, memeId, {
    actor: removedBy,
    reason: `force_remove: ${reason}`,
    detail: JSON.stringify({ removed_by_name: removedByName })
  });
}
