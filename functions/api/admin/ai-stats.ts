import type { Env } from '../../_shared/d1r2'

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const authHeader = request.headers.get('Authorization')
  if (!env.ADMIN_API_TOKEN || !authHeader || authHeader !== `Bearer ${env.ADMIN_API_TOKEN}`) {
    return Response.json({ error: 'Unauthorised' }, { status: 401 })
  }

  const [totals, distribution] = await Promise.all([
    env.DB.prepare(`
      SELECT COUNT(CASE WHEN is_active = 1 THEN 1 END) AS active,
             COUNT(ai_category) AS categorised,
             AVG(CASE WHEN ai_category IS NOT NULL THEN ai_confidence END) AS avg_conf,
             COUNT(CASE WHEN ai_category IS NOT NULL AND ai_confidence < 0.6 THEN 1 END) AS low_conf
      FROM memes
    `).first<{active: number, categorised: number, avg_conf: number | null, low_conf: number}>(),
    env.DB.prepare(`
      SELECT ai_category, COUNT(*) as count, AVG(ai_confidence) as avg_confidence
      FROM memes WHERE ai_category IS NOT NULL
      GROUP BY ai_category ORDER BY count DESC
    `).all(),
  ])

  const total            = totals?.active ?? 0
  const totalCategorised = totals?.categorised ?? 0

  return Response.json({
    total_memes:          total,
    total_ai_categorised: totalCategorised,
    total_uncategorised:  total - totalCategorised,
    percent_complete:     total > 0 ? Math.round((totalCategorised / total) * 100) : 0,
    avg_confidence:       Math.round((totals?.avg_conf ?? 0) * 100) / 100,
    low_confidence_count: totals?.low_conf ?? 0,
    category_distribution: distribution.results,
  })
}
