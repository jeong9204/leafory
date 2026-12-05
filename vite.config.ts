import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { leaforyPwa } from './build/pwa-plugin.ts'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vitest/config'

const cert = process.env.LEAFORY_HTTPS_CERT
const key = process.env.LEAFORY_HTTPS_KEY
if (Boolean(cert) !== Boolean(key))
  throw new Error(
    'LEAFORY_HTTPS_CERT와 LEAFORY_HTTPS_KEY를 함께 설정해 주세요.',
  )
const https =
  cert && key ? { cert: readFileSync(cert), key: readFileSync(key) } : undefined

const version = JSON.parse(
  readFileSync(new URL('./web-release.json', import.meta.url), 'utf8'),
).version as string
let buildId = process.env.VERCEL_GIT_COMMIT_SHA || ''
if (!buildId) {
  try {
    buildId = execFileSync('git', ['rev-parse', 'HEAD'], {
      encoding: 'utf8',
    }).trim()
    if (
      execFileSync('git', ['status', '--porcelain'], {
        encoding: 'utf8',
      }).trim()
    )
      buildId += '-dirty'
  } catch {
    buildId = 'local'
  }
}

const buildTime = new Date().toISOString()
const commitSha =
  process.env.VERCEL_GIT_COMMIT_SHA || buildId.replace(/-dirty$/, '')

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __BUILD_ID__: JSON.stringify(`${buildId}-${buildTime}`),
    __BUILD_TIME__: JSON.stringify(buildTime),
    __COMMIT_SHA__: JSON.stringify(commitSha),
  },
  server: { https },
  preview: { https },
  plugins: [react(), tailwindcss(), leaforyPwa()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    clearMocks: true,
    maxWorkers: 2,
  },
})
