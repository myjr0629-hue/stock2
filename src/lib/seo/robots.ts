import type { Metadata } from 'next';

/**
 * 색인하는 공개 페이지의 robots — 큰 이미지 미리보기(구글 디스커버 조건)를 함께 허용한다.
 * 페이지가 robots 를 따로 내면 루트 layout 의 값이 통째로 덮이므로, 각 페이지가 이 값을 그대로 쓴다.
 * 색인하지 않는 페이지는 { index: false, follow: true } 만 낸다.
 */
export const INDEX_ROBOTS = {
  index: true,
  follow: true,
  googleBot: { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1, 'max-video-preview': -1 },
} satisfies Metadata['robots'];
