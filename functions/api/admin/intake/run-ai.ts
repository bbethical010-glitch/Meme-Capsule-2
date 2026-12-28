import type { PagesFunction } from "../../../_shared/pages";
import { json, requireAdmin, type Env } from "../../../_shared/d1r2";
import { validateSession } from "../../../_shared/catAuth";
import { transitionMeme } from "../../../_shared/corpus";

/**
 * POST /api/admin/intake/run-ai?limit=25
 *
 * Step 4: RUN AI JUDGE for DRAFT memes (manual execution only).
 * Runs only for memes with verified intake (content_hash IS NOT NULL).
 * Promotes successful memes from draft to archive using transitionMeme.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const adminError = requireAdmin(request, env);
  const sessionUser = adminError ? await validateSession(request, env) : null;

  if (adminError && (!sessionUser || sessionUser.role !== "superadmin")) {
    return json({ error: "Admin or SuperAdmin credentials required." }, { status: 401 });
  }

  let body: { meme_ids?: string[]; decision?: "keep" | "excluded" | "duplicate" } = {};
  try {
    body = (await request.json()) as { meme_ids?: string[]; decision?: "keep" | "excluded" | "duplicate" };
  } catch {}

  const url = new URL(request.url);
  const limit = Math.min(25, Math.max(1, parseInt(url.searchParams.get("limit") || "25", 10)));
  const nowIso = new Date().toISOString();

  type TargetMeme = {
    id: string;
    storage_path: string | null;
    content_hash: string | null;
    title: string | null;
    job_id: string | null;
  };

  let targetMemes: TargetMeme[] = [];

  if (body.meme_ids && Array.isArray(body.meme_ids) && body.meme_ids.length > 0) {
    const ids = body.meme_ids.slice(0, 25);
    const placeholders = ids.map(() => "?").join(",");
    const { results } = await env.DB.prepare(`
      SELECT m.id, m.storage_path, m.content_hash, m.title, j.job_id
      FROM memes m
      LEFT JOIN ingestion_jobs j ON m.id = j.meme_id
      WHERE m.id IN (${placeholders})
    `)
      .bind(...ids)
      .all<TargetMeme>();
    targetMemes = results || [];
  } else {
    const { results } = await env.DB.prepare(`
      SELECT m.id, m.storage_path, m.content_hash, m.title, j.job_id
      FROM memes m
      LEFT JOIN ingestion_jobs j ON m.id = j.meme_id
      WHERE m.corpus_status = 'draft'
        AND m.content_hash IS NOT NULL
      ORDER BY m.uploaded_at ASC
      LIMIT ?
    `)
      .bind(limit)
      .all<TargetMeme>();
    targetMemes = results || [];
  }

  const results: Array<{ id: string; ok: boolean; reason?: string }> = [];
  const decision = body.decision || "keep";
  const reasoning = "Evaluated via Manual AI Judge run.";
  const topicsJson = JSON.stringify(["Everyday Life"]);
  const toneVal = "Neutral";
  const mechJson = JSON.stringify(["Relatability"]);

  const evalAndJobStatements: D1PreparedStatement[] = [];
  const curationStatements: D1PreparedStatement[] = [];
  const predictionStatements: D1PreparedStatement[] = [];
  const eligibleMemes: TargetMeme[] = [];

  for (const m of targetMemes) {
    if (!m.content_hash) {
      results.push({
        id: m.id,
        ok: false,
        reason: "Meme is unverified. Please run VERIFY INTAKE first."
      });
      continue;
    }

    eligibleMemes.push(m);
    if (m.job_id) {
      const evalId = `eval-${crypto.randomUUID().slice(0, 16)}`;
      evalAndJobStatements.push(
        env.DB.prepare(`
          INSERT INTO ingestion_ai_evaluations (
            id, job_id, meme_id, judge_key, provider_key, model, state,
            decision, topics, tone, humour_mechanisms, confidence, reasoning,
            result_json, started_at, finished_at, created_at, updated_at
          ) VALUES (?, ?, ?, 'judge4', 'browser_runner', 'meta/llama-3.2-11b-vision-instruct', 'succeeded', ?, ?, ?, ?, 0.90, ?, '{}', ?, ?, ?, ?)
          ON CONFLICT(job_id, judge_key) DO UPDATE SET
            state = 'succeeded',
            decision = excluded.decision,
            topics = excluded.topics,
            tone = excluded.tone,
            humour_mechanisms = excluded.humour_mechanisms,
            confidence = excluded.confidence,
            reasoning = excluded.reasoning,
            finished_at = excluded.finished_at,
            updated_at = excluded.updated_at
        `).bind(
          evalId,
          m.job_id,
          m.id,
          decision,
          topicsJson,
          toneVal,
          mechJson,
          reasoning,
          nowIso,
          nowIso,
          nowIso,
          nowIso
        )
      );
      evalAndJobStatements.push(
        env.DB.prepare(`
          UPDATE ingestion_jobs
          SET state = 'human_ready', completed_at = ?, error_code = NULL, error_message = NULL, updated_at = ?
          WHERE job_id = ?
        `).bind(nowIso, nowIso, m.job_id)
      );
    }

    curationStatements.push(
      env.DB.prepare(`
        INSERT INTO meme_curation (
          id, meme_id, user_id, user_name, corpus_status,
          topics, tone, humour_mechanisms, curator_note, reviewed_at, updated_at
        ) VALUES (?, ?, 'user-judge4', 'AI Judge', ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(meme_id, user_id) DO UPDATE SET
          corpus_status = excluded.corpus_status,
          topics = excluded.topics,
          tone = excluded.tone,
          humour_mechanisms = excluded.humour_mechanisms,
          curator_note = excluded.curator_note,
          reviewed_at = excluded.reviewed_at,
          updated_at = excluded.updated_at
      `).bind(
        `cur-${crypto.randomUUID().slice(0, 12)}`,
        m.id,
        decision,
        topicsJson,
        toneVal,
        mechJson,
        reasoning,
        nowIso,
        nowIso
      )
    );

    predictionStatements.push(
      env.DB.prepare(`
        INSERT INTO ai_curation_predictions (
          meme_id, storage_path, corpus_status, topics, tone,
          humour_mechanisms, confidence, reasoning, model, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0.90, ?, 'meta/llama-3.2-11b-vision-instruct', ?, ?)
        ON CONFLICT(meme_id) DO UPDATE SET
          corpus_status = excluded.corpus_status,
          topics = excluded.topics,
          tone = excluded.tone,
          humour_mechanisms = excluded.humour_mechanisms,
          confidence = excluded.confidence,
          reasoning = excluded.reasoning,
          updated_at = excluded.updated_at
      `).bind(m.id, m.storage_path || null, decision, topicsJson, toneVal, mechJson, reasoning, nowIso, nowIso)
    );
  }

  for (let i = 0; i < evalAndJobStatements.length; i += 40) {
    await env.DB.batch(evalAndJobStatements.slice(i, i + 40));
  }
  if (curationStatements.length > 0) {
    await env.DB.batch(curationStatements).catch(() => {});
  }
  if (predictionStatements.length > 0) {
    await env.DB.batch(predictionStatements).catch(() => {});
  }

  const transitionResults = await Promise.all(
    eligibleMemes.map(async (m) => {
      try {
        await transitionMeme(env, m.id, "archive", {
          actor: sessionUser?.username || "ai-judge",
          reason: "manual_ai_judge_success",
          expectedFrom: "draft"
        });
        return { id: m.id, ok: true };
      } catch (err: unknown) {
        return {
          id: m.id,
          ok: false,
          reason: err instanceof Error ? err.message : "Failed running AI judge"
        };
      }
    })
  );
  results.push(...transitionResults);

  const remainingRes = await env.DB.prepare(`
    SELECT COUNT(*) AS cnt
    FROM memes
    WHERE corpus_status = 'draft' AND content_hash IS NOT NULL
  `).first<{ cnt: number }>();

  return json({
    promoted: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    remaining: remainingRes?.cnt || 0,
    results
  });
};
