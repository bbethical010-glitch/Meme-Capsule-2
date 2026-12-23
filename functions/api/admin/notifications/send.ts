import { json, requireAdmin, type Env } from "../../../_shared/d1r2";
import type { PagesFunction } from "../../../_shared/pages";

// The old endpoint accepted arbitrary recipient tokens and bypassed daily limits.
export const onRequestPost: PagesFunction<Env> = ({request,env}) =>
  requireAdmin(request,env) || json({error:"Use the Control Room confirmation flow."},{status:410});
