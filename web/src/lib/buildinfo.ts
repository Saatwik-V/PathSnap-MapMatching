import { REPO_URL } from './content';

declare const __BUILD_COMMIT__: string;
declare const __BUILD_BRANCH__: string;
declare const __BUILD_TIME__: string;

export interface BuildInfo {
  /** full commit SHA, or null when the build did not run on Vercel */
  commit: string | null;
  branch: string | null;
  /** ISO time the bundle was built */
  builtAt: string | null;
  commitUrl: string | null;
}

const val = (read: () => string): string | null => {
  try {
    const v = read();
    return v ? v : null;
  } catch {
    return null; // the constant is only defined in a Vite build
  }
};

/** Facts injected at build time (see vite.config.ts). The commit and branch exist only when Vercel built the page; nothing is invented otherwise. */
export function readBuildInfo(): BuildInfo {
  const commit = val(() => __BUILD_COMMIT__);
  return {
    commit,
    branch: val(() => __BUILD_BRANCH__),
    builtAt: val(() => __BUILD_TIME__),
    commitUrl: commit && /^[0-9a-f]{7,40}$/i.test(commit) ? `${REPO_URL}/commit/${commit}` : null,
  };
}
