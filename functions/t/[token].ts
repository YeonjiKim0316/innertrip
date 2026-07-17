// /t/{token} — 공유 URL의 관문. 세션 있으면 대시보드, 없으면 비번 게이트로.
import { Env, getLiveTrip } from '../lib/supa';
import { verifySession, getCookie, sessionCookieName } from '../lib/session';

interface SessEnv extends Env { SESSION_SECRET: string; }

export const onRequestGet: PagesFunction<SessEnv> = async ({ params, env, request }) => {
  const token = String(params.token || '');
  if (!/^[a-z0-9]{8}$/.test(token)) return Response.redirect(new URL('/', request.url).href, 302);

  const trip = await getLiveTrip(env, token);
  const base = new URL(request.url);
  if (!trip) return Response.redirect(new URL('/gone.html', base).href, 302);
  if (trip.is_sandbox) return Response.redirect(new URL('/preview.html?t=' + token, base).href, 302);

  const sess = getCookie(request, sessionCookieName(token));
  const valid = await verifySession(env.SESSION_SECRET, sess);
  const dest = valid === token ? '/trip.html?t=' + token : '/gate.html?t=' + token;
  return Response.redirect(new URL(dest, base).href, 302);
};
