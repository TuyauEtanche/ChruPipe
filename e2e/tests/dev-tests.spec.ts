import { test, expect, session } from '../lib/fixtures'

test('a normal profile cannot read the test results', async ({ context }) => {
  const response = await context.request.get(`${session.url}/api/dev-tests/runs`)
  expect(response.status()).toBe(403)
})
