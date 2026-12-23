import { json, requireAdmin, type Env } from "../../../_shared/d1r2";
import type { PagesFunction } from "../../../_shared/pages";

export const onRequest: PagesFunction<Env> = ({request,env,next}) => {
  const denied = requireAdmin(request,env);
  if (denied) return denied;
  const path=new URL(request.url).pathname.replace(/\/+$/,"");
  if(request.method!=="GET" && path!=="/api/admin/notifications/control"){
    return json({error:"Legacy notification writes are retired. Use the Control Room."},{status:410});
  }
  return next();
};
