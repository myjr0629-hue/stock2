// IndexNow 제출 — Bing·Naver·Yandex·Seznam 이 함께 받는다(구글은 비참여). 키 파일은 public/<키>.txt 로 공개돼 있다(비밀값 아님).
export const INDEXNOW_HOST = 'www.signumhq.com';
export const INDEXNOW_KEY = process.env.INDEXNOW_KEY || 'a23324ff2f2e147eb4364b1661650b47';

export function submitIndexNow(urlList: string[]): Promise<Response> {
  return fetch('https://api.indexnow.org/IndexNow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host: INDEXNOW_HOST, key: INDEXNOW_KEY, keyLocation: `https://${INDEXNOW_HOST}/${INDEXNOW_KEY}.txt`, urlList }),
    signal: AbortSignal.timeout(15_000),
  });
}
