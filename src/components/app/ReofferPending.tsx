'use client';

import { useLayoutEffect } from 'react';
import { holdReoffer } from '@/lib/app/reofferPriority';

// 동적 모듈을 기다리는 동안에도 먼저 판정할 시트가 있다.
export function ReofferPending() {
  useLayoutEffect(holdReoffer, []);
  return null;
}
