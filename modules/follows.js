'use strict';
// Instagram-style follow lists: followers / following with search, follow-back state, remove follower.
module.exports = (kit) => {
  const { route, db, A, bad, forbidden, notFound, findUser, follows, isBlockedEitherWay, notify } = kit;
  const likeQ = (q) => '%' + String(q || '').trim().slice(0, 40).replace(/[%_\\]/g, '\\$&') + '%';
  function list(c, which) {
    const u = findUser(c.params.username); const me = c.user.id;
    if (u.id !== me && isBlockedEitherWay(me, u.id)) throw notFound('User not found');
    if (u.is_private && u.id !== me && !follows(me, u.id)) throw forbidden('This account is private.');
    const q = likeQ(c.query.get('q')); const off = Math.max(0, parseInt(c.query.get('offset'), 10) || 0);
    const col = which === 'followers' ? 'f.follower_id' : 'f.followee_id'; const me_col = which === 'followers' ? 'f.followee_id' : 'f.follower_id';
    const rows = db.prepare(`SELECT x.id, x.username, x.full_name, x.avatar_url,
        EXISTS(SELECT 1 FROM follows a WHERE a.follower_id=@me AND a.followee_id=x.id) is_following,
        EXISTS(SELECT 1 FROM follows b WHERE b.follower_id=x.id AND b.followee_id=@me) follows_me
      FROM follows f JOIN users x ON x.id=${col}
      WHERE ${me_col}=@uid AND x.status IN ('active','restricted')
        AND NOT EXISTS (SELECT 1 FROM blocks bl WHERE (bl.blocker_id=@me AND bl.blocked_id=x.id) OR (bl.blocker_id=x.id AND bl.blocked_id=@me))
        AND (x.username LIKE @q ESCAPE '\\' OR x.full_name LIKE @q ESCAPE '\\')
      ORDER BY f.created_at DESC LIMIT 51 OFFSET @off`).all({ me, uid: u.id, q, off });
    return { users: rows.slice(0, 50).map((r) => ({ id: r.id, username: r.username, full_name: r.full_name, avatar_url: r.avatar_url, is_following: !!r.is_following, follows_me: !!r.follows_me, is_me: r.id === me })), next_offset: rows.length > 50 ? off + 50 : 0, is_me: u.id === me };
  }
  route('GET', '/api/users/:username/followers', (c) => list(c, 'followers'));
  route('GET', '/api/users/:username/following', (c) => list(c, 'following'));
  // remove someone from MY followers (they stop following me)
  route('DELETE', '/api/me/followers/:username', (c) => { const u = findUser(c.params.username); db.prepare('DELETE FROM follows WHERE follower_id=? AND followee_id=?').run(u.id, c.user.id); return { ok: true }; });
};
