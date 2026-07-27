import { LocalClient } from './client'

/**
 * Vitest globalSetup.
 *
 * In local mode (no APP_URL) this boots the real Nuxt app once for the whole
 * run and publishes its URL via TEST_SERVER_URL, so individual spec files
 * share a single server. In deployed mode it does nothing at all.
 */
export default async function setup() {
  if (process.env.APP_URL) {
    // Deployed mode: nothing to boot.
    return
  }

  const client = new LocalClient()
  await client.init()
  process.env.TEST_SERVER_URL = client.baseUrl
  console.log(`[test] Nuxt app ready at ${client.baseUrl}`)

  return async () => {
    delete process.env.TEST_SERVER_URL
    await client.close()
  }
}
