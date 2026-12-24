import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../db/sqlite';
import pkg from '../../package.json';

export const APP_VERSION: string = pkg.version;

/** Optional build-time default for the update repository, e.g. VITE_UPDATE_REPO=yourname/kno-os. */
export const DEFAULT_UPDATE_REPO: string = String(import.meta.env.VITE_UPDATE_REPO ?? '').trim();

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

export interface UpdateRelease {
  tag: string;
  version: string;
  name: string;
  htmlUrl: string;
  notes: string;
  publishedAt: string;
  prerelease: boolean;
  assets: ReleaseAsset[];
}

/** Accepts "owner/repo", "https://github.com/owner/repo" or with a trailing slash/.git. */
export function normalizeUpdateRepo(input: string): string {
  let text = input.trim();
  if (!text) return '';
  text = text.replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '').replace(/\.git$/i, '');
  // A pasted browser URL may include extra path segments (/releases...): keep only owner/repo.
  const parts = text.split('/').filter(Boolean);
  if (parts.length < 2) throw new Error('仓库格式应为 owner/repo（例如 yourname/kno-os），请检查后重试');
  const repo = `${parts[0]}/${parts[1]}`;
  const valid = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)
    && parts[0] !== '.' && parts[0] !== '..' && parts[1] !== '.' && parts[1] !== '..'
    && repo.length <= 140;
  if (!valid) throw new Error('仓库名只能包含字母、数字、点、下划线和短横线，格式如 yourname/kno-os');
  return repo;
}

export function releasesPageUrl(repo: string): string {
  return `https://github.com/${repo}/releases`;
}

export function normalizeVersion(raw: string): string {
  const cleaned = raw.trim().replace(/^v/i, '');
  const match = cleaned.match(/\d+(?:\.\d+){0,3}/);
  if (!match) throw new Error(`Release 的标签「${raw}」不是有效版本号（建议使用 v0.8.0 这样）`);
  return match[0];
}

/** Numeric semver-ish comparison (enough for release tags like v0.8.0). Returns >0 when a is newer. */
export function compareVersions(a: string, b: string): number {
  const clean = (v: string) => v.trim().replace(/^v/i, '').split('-')[0].split('+')[0];
  const pa = clean(a).split('.').map(n => Number(n) || 0);
  const pb = clean(b).split('.').map(n => Number(n) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function isNewerVersion(latest: string, current: string): boolean {
  return compareVersions(latest, current) > 0;
}

/** Parse the raw GitHub "latest release" JSON shape (kept pure so it can be tested independently). */
export function parseLatestRelease(raw: string): UpdateRelease {
  let obj: Record<string, unknown>;
  try { obj = JSON.parse(raw) as Record<string, unknown>; }
  catch { throw new Error('GitHub 返回的内容不是有效 JSON'); }
  if (!obj || typeof obj !== 'object') throw new Error('GitHub 返回的数据格式异常');
  const tag = typeof obj.tag_name === 'string' ? obj.tag_name.trim() : '';
  const htmlUrl = typeof obj.html_url === 'string' ? obj.html_url : '';
  if (!tag || !htmlUrl) throw new Error('这个 Release 缺少 tag 或页面地址，暂时无法读取版本信息');
  if (!/^https:\/\/github\.com\//.test(htmlUrl)) throw new Error('Release 页面地址不是 GitHub 的 https 链接');
  const version = normalizeVersion(tag);
  const assets: ReleaseAsset[] = Array.isArray(obj.assets)
    ? (obj.assets as Array<Record<string, unknown>>)
      .filter(a => a && typeof a.browser_download_url === 'string' && /^https:\/\/github\.com\//.test(a.browser_download_url))
      .map(a => ({
        name: typeof a.name === 'string' ? a.name : '',
        browser_download_url: a.browser_download_url as string,
        size: Number(a.size) || 0,
      }))
    : [];
  return {
    tag,
    version,
    name: typeof obj.name === 'string' ? obj.name : '',
    htmlUrl,
    notes: typeof obj.body === 'string' ? obj.body : '',
    publishedAt: typeof obj.published_at === 'string' ? obj.published_at : '',
    prerelease: Boolean(obj.prerelease),
    assets,
  };
}

/** Query the configured public repo's latest GitHub Release. Never downloads or installs anything. */
export async function fetchLatestRelease(repoInput: string): Promise<UpdateRelease> {
  const repo = normalizeUpdateRepo(repoInput);
  if (!repo) throw new Error('还没有填写更新仓库。请填写你的 GitHub 公开仓库 owner/repo，例如 yourname/kno-os');
  let raw: string;
  if (isTauriRuntime()) {
    raw = await invoke<string>('fetch_github_latest_release', { repo });
  } else {
    let res: Response;
    try {
      res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      });
    } catch (e) {
      throw new Error(`无法连接 GitHub（请检查网络或代理）：${e instanceof Error ? e.message : String(e)}`);
    }
    if (res.status === 404) throw new Error('找不到这个公开仓库，或它还没有发布 Release（404）');
    if (res.status === 403 || res.status === 429) throw new Error('GitHub API 暂时限流或无权限（403/429）；请稍后再试，也可以直接打开 GitHub Releases 页面');
    if (!res.ok) throw new Error(`GitHub 返回 ${res.status}：${(await res.text()).slice(0, 240)}`);
    raw = await res.text();
  }
  return parseLatestRelease(raw);
}

/** Open a GitHub release/download URL in the system browser. Only github.com https links are accepted. */
export async function openGitHubUrl(url: string): Promise<void> {
  if (!/^https:\/\/github\.com\//.test(url)) throw new Error('只能打开 GitHub 的 https 链接');
  if (isTauriRuntime()) {
    await invoke('open_external_link', { url });
    return;
  }
  const opened = window.open(url, '_blank', 'noopener,noreferrer');
  if (!opened) throw new Error('浏览器拦截了新窗口，请手动复制链接到浏览器打开');
}
