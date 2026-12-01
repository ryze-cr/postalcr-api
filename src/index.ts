// Registra quién usa la API y entrega los archivos estáticos igual que antes.
//
// Cada solicitud deja:
// - un registro en Workers Logs (gráficos del dashboard "PostalCR" en Observability, 7 días)
// - un punto en Analytics Engine, dataset "postalcr_api" (consultas SQL, 90 días)
//
// No se guarda la IP: solo un hash que cambia cada día, suficiente para contar usuarios
// distintos por día sin poder identificar a nadie.

interface Env {
  ASSETS: Fetcher;
  USO: AnalyticsEngineDataset;
}

const enc = new TextEncoder();

async function usuarioDelDia(ip: string, dia: string) {
  const hash = await crypto.subtle.digest('SHA-256', enc.encode(`postalcr:${dia}:${ip}`));
  return [...new Uint8Array(hash).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function tipoDeCliente(ua: string, origen: string) {
  const u = ua.toLowerCase();
  if (!u) return 'sin-ua';
  if (/bot|crawl|spider|slurp|scan|preview|headless|monitor|uptime/.test(u)) return 'bot';
  if (/curl|wget|python|httpie|go-http|node|axios|undici|okhttp|java\/|ruby|php|postman|insomnia|deno|bun\//.test(u)) return 'script';
  if (origen) return 'web';
  if (u.includes('mozilla')) return 'navegador';
  return 'otro';
}

function hostDe(valor: string | null) {
  if (!valor) return '';
  try {
    return new URL(valor).host;
  } catch {
    return '';
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const res = await env.ASSETS.fetch(req);

    try {
      const url = new URL(req.url);
      const ua = req.headers.get('User-Agent') ?? '';
      const origen = hostDe(req.headers.get('Origin')) || hostDe(req.headers.get('Referer'));
      const ip = req.headers.get('CF-Connecting-IP') ?? '';
      const pais = (req.cf?.country as string | undefined) ?? '';
      const ok = res.status >= 200 && res.status < 300;
      const cliente = tipoDeCliente(ua, origen);
      const usuario = ip ? await usuarioDelDia(ip, new Date().toISOString().slice(0, 10)) : '';

      // Workers Logs: cada campo se puede filtrar y agrupar en el dashboard.
      console.log({
        api: 'uso',
        ruta: url.pathname,
        estado: res.status,
        ok,
        cliente,
        origen: origen || '(directo)',
        pais,
        usuario,
        ua: ua.slice(0, 200),
      });

      env.USO?.writeDataPoint({
        indexes: [url.pathname.slice(0, 96)],
        blobs: [url.pathname, String(res.status), cliente, origen, pais, usuario, ua.slice(0, 200), req.method],
        doubles: [res.status, ok ? 1 : 0],
      });
    } catch (e) {
      console.error('registro de uso falló', e);
    }

    return res;
  },
} satisfies ExportedHandler<Env>;
