import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig, loadEnv, type ProxyOptions } from 'vite'

// Hosts allowed to reach the dev/preview server through a tunnel (ngrok, Serveo).
// A leading dot allows every subdomain, so new random tunnel URLs keep working.
const allowedHosts = [
  // ngrok
  '.ngrok-free.dev', '.ngrok-free.app', '.ngrok.app', '.ngrok.io', '.ngrok.dev',
  // Serveo
  '.serveo.net', '.serveousercontent.com',
]

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  let target = (env.OLLAMA_HOST || 'http://localhost:11434').trim()
  if (!/^https?:\/\//.test(target)) target = `http://${target}`
  target = target.replace('0.0.0.0', 'localhost')

  // /ollama/* -> local Ollama. The browser's Origin header is dropped so Ollama's CORS check
  // doesn't reject pages opened through a tunnel.
  const proxy: Record<string, ProxyOptions> = {
    '/ollama': {
      target,
      changeOrigin: true,
      rewrite: (p) => p.replace(/^\/ollama/, ''),
      configure: (p) => p.on('proxyReq', (req) => req.removeHeader('origin')),
    },
  }

  return {
    // Relative asset paths: the same build works at https://<user>.github.io/<repo>/, on a custom domain,
    // or in any sub-folder, with no rebuild when the address changes.
    base: command === 'build' ? './' : '/',
    plugins: [svelte()],
    server: { allowedHosts, proxy },
    preview: { allowedHosts, proxy },
  }
})
