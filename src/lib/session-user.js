// 冷启动时从 Supabase 自己的本地会话里取出账号标识，用来先画出已登录界面。
// 不复制 access_token / refresh_token：凭证只留在 Supabase 客户端的存储里。
const SESSION_KEY = /^sb-.+-auth-token$/;

function storage() {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

export function readStoredSessionUser() {
  const target = storage();
  if (!target) return null;
  try {
    for (let index = 0; index < target.length; index += 1) {
      const name = target.key(index);
      if (!name || !SESSION_KEY.test(name)) continue;
      const saved = JSON.parse(target.getItem(name) || 'null');
      const user = saved?.user;
      if (!user || typeof user.id !== 'string' || !user.id) continue;
      if (typeof saved.refresh_token !== 'string' || !saved.refresh_token) continue;
      return { id: user.id, email: typeof user.email === 'string' ? user.email : '' };
    }
  } catch {
    return null;
  }
  return null;
}
