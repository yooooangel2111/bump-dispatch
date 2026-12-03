import { ApiError } from './errors.js';

export function requireActor(db, actor) {
  const user=typeof actor?.id==='string'?db.prepare(`SELECT id,username,display_name AS displayName,role,ward_id AS ward,is_demo AS isDemo FROM users WHERE id=? AND active=1`).get(actor.id):null;
  if(!user)throw new ApiError(401,'AUTH_REQUIRED','請先登入，或重新登入後再操作。');
  return user;
}
export function requireAdmin(db, actor) {
  const user=requireActor(db,actor);
  if(user.role!=='admin')throw new ApiError(403,'ADMIN_REQUIRED','此操作僅限管理人員。');
  return user;
}
export function requireWardAccess(db, actor, ward) {
  const user=requireActor(db,actor);
  if(user.role!=='admin'&&user.ward!==ward)throw new ApiError(403,'WARD_FORBIDDEN','只能處理自己所屬病房的借用需求。');
  return user;
}
