import { router } from 'expo-router';

import { request } from '@/api/client';

jest.mock('expo-secure-store', () => ({ getItemAsync: async () => null, deleteItemAsync: async () => {} }));
jest.mock('expo-router', () => ({ router: { replace: jest.fn() } }));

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

test('로그인하지 않고 안쪽 화면을 열면(웹 주소 직접 입력) 로그인 화면으로 간다', async () => {
  jest.spyOn(console, 'info').mockImplementation(() => {});
  globalThis.fetch = jest.fn().mockResolvedValue({
    status: 401, text: async () => '{"code":"UNAUTHORIZED","message":"로그인이 필요합니다."}', headers: new Headers(),
  });

  await expect(request('/api/v1/workout-days')).rejects.toMatchObject({ status: 401 });

  expect(router.replace).toHaveBeenCalledWith({ pathname: '/', params: { reason: 'UNAUTHORIZED' } });
});
