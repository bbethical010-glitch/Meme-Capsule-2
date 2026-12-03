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
): Promise<{ success: boolean; r2_deleted: number }> {
  // Authoritative full purge through purgeMeme (R2 first, 19 child tables + memes, meme_purge_log audit)
  const result = await purgeMeme(env, memeId, {
    actor: removedBy,
    reason: `force_remove: ${reason}`,
    detail: JSON.stringify({ removed_by_name: removedByName })
  });

  console.info("[purge] hard-purged meme", {
    meme_id: memeId,
    reason,
    removed_by: removedBy,
    r2_deleted: result.r2_deleted
  });

  return result;
}
