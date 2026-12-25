import { request } from '@/api/client';

jest.mock('expo-secure-store', () => ({ getItemAsync: async () => null }));
jest.mock('expo-router', () => ({ router: {} }));

test('Cloudflare의 HTML 413 응답은 추적 ID가 있는 ApiError가 되고 로그에 남는다', async () => {
  const info = jest.spyOn(console, 'info').mockImplementation(() => {});
  const traceId = 'a'.repeat(32);
  const fetchMock = jest.fn().mockResolvedValue({
    status: 413, text: async () => '<html>413 Payload Too Large</html>', headers: new Headers({ 'cf-ray': 'ray-1' }),
  });
  globalThis.fetch = fetchMock;

  await expect(request('/x', { traceId })).rejects.toMatchObject({ status: 413, code: 'UNKNOWN', traceId });

  expect(fetchMock.mock.calls[0][1].headers.traceparent).toMatch(new RegExp(`^00-${traceId}-[0-9a-f]{16}-01$`));
  expect(info).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`event=api_failed traceId=${traceId} .*status=413 .*cfRay=ray-1`)));
});
