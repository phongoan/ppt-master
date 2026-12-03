import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import type { IncomingMessage } from 'node:http'

function originMatchesRequestHost(request: IncomingMessage): boolean {
  const origin = request.headers.origin
  if (!origin) return true

  try {
    const originUrl = new URL(origin)
    const requestHost = request.headers.host
    return Boolean(requestHost) && originUrl.host.toLowerCase() === requestHost?.toLowerCase()
  } catch {
    return false
  }
}

function originGuard(): Plugin {
  return {
    name: 'ppt-master-origin-guard',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split('?', 1)[0]
        if (path !== '/api' && path !== '/health') {
          next()
          return
        }

        if (originMatchesRequestHost(request)) {
          next()
          return
        }

        response.statusCode = 403
        response.setHeader('Content-Type', 'application/json; charset=utf-8')
        response.setHeader('Cache-Control', 'no-store')
        response.end(JSON.stringify({ ok: false, error: 'Request origin is not allowed.' }))
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), originGuard()],
  server: {
    host: '0.0.0.0',
    port: 1420,
    strictPort: true,
    allowedHosts: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8765',
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyReq', (proxyRequest, request) => {
            if (originMatchesRequestHost(request)) {
              proxyRequest.setHeader('Origin', 'http://localhost:1420')
            } else {
              proxyRequest.destroy(new Error('Request origin is not allowed.'))
            }
          })
        },
      },
      '/health': {
        target: 'http://127.0.0.1:8765',
        changeOrigin: true,
        configure(proxy) {
          proxy.on('proxyReq', (proxyRequest, request) => {
            if (originMatchesRequestHost(request)) {
              proxyRequest.setHeader('Origin', 'http://localhost:1420')
            } else {
              proxyRequest.destroy(new Error('Request origin is not allowed.'))
            }
          })
        },
      },
    },
  },
})
