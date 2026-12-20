import type { FunnelSrc } from './funnelSchema';

// ★12/20 신규 관문 화면 모듈(청크) 선로딩 — 안드 청크 8초+ 5/13 은 설정 도착 뒤에야 import 를 시작해 생긴 몫이 크다.
// 앱 시작 때 설정 읽기와 «동시에» 받기 시작하고, 판정은 같은 약속을 기다린다(두 번 받지 않는다).
// 걸린(stall) 청크를 다시 요청하는 것은 하지 않는다: webpack 은 같은 청크가 끝나기 전(최대 120초) import 를 다시 불러도
// 같은 대기 약속을 돌려주고, 강제로 새 요청을 넣으려면 webpack 내부(스크립트 태그·installedChunks)를 건드려야 한다.
export type GatePrefetchSrc = Extract<FunnelSrc, `hg_pf_${string}`>;

export function gatePrefetchBucket(ms: number): GatePrefetchSrc {
  return ms < 2000 ? 'hg_pf_lt2' : ms < 5000 ? 'hg_pf_2to5' : ms < 8000 ? 'hg_pf_5to8' : 'hg_pf_8p';
}

/** 같은 모듈 import 를 한 실행(WebView) 동안 한 약속으로 공유한다. 실패하면 다음 호출이 다시 받는다(webpack 도 실패한 청크는 다시 받는다). */
export function createChunkLoader<M>(load: () => Promise<M>) {
  let pending: Promise<M> | null = null;
  let prefetched = false;
  const get = (): Promise<M> => {
    if (!pending) {
      const p = load();
      pending = p;
      p.catch(() => { if (pending === p) pending = null; });
    }
    return pending;
  };
  return {
    get,
    /** 앱 시작 선로딩 — 실행당 1번만(비콘: 시작 · 완료 소요 구간 · 실패). 돌려주는 약속은 get() 과 같다. */
    prefetch(report: (src: GatePrefetchSrc) => void, now: () => number = () => performance.now()): Promise<M> | null {
      if (prefetched) return null;
      prefetched = true;
      const startedAt = now();
      report('hg_pf_start');
      const p = get();
      p.then(() => report(gatePrefetchBucket(now() - startedAt)), () => report('hg_pf_fail'));
      return p;
    },
  };
}
