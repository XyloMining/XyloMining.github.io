// Builds stats.json (views, likes, followers per platform) for the feed page.
// YouTube: Data API channel totals when YOUTUBE_API_KEY is set, otherwise the sum of views in postsyt.json (the accumulated YouTube data set, never below the last known total). Likes are always the sum of per-video likes in postsyt.json (channel statistics has no like total), never below the last known total.
// Instagram and TikTok: postsig.json / poststt.json (per-post views, likes) from Buffer, written in the daily Claude update. Totals cover posts published through Buffer.
// Reddit and X rows appear once postsrd.json / postsx.json have posts, or once manual counts exist in data/followers.json. stats.json merges every per-platform file; the files stay separate.
// Followers are not available from Buffer: they come from data/followers.json (also X following/posts and Reddit karma/posts/contributions; karma is not counted as likes), else the last known value.
// TikTok falls back to data/tiktok_metrics.json (scripts/tiktok_stats.py) only if poststt.json is missing.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const read = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null);
const prev = read("stats.json");
const prevOf = (name) => prev?.platforms?.find((p) => p.platform === name);
const YT_CHANNEL = "UCXUPLb9x-nzQb-0H3A5WVow";
const empty = (platform, handle) => ({ platform, handle, followers: null, views: null, likes: null, videos: null });
const manual = read("data/followers.json") ?? {};
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

async function youtube() {
  const old = prevOf("YouTube") ?? empty("YouTube", "@xylomining");
  const yt = read("postsyt.json") ?? [];
  const likes = yt.length ? Math.max(yt.reduce((s, p) => s + (p.likes ?? 0), 0), old.likes ?? 0) : old.likes ?? null;
  const key = process.env.YOUTUBE_API_KEY;
  if (key) {
    const r = await fetch(`https://www.googleapis.com/youtube/v3/channels?part=statistics&id=${YT_CHANNEL}&key=${key}`);
    if (r.ok) {
      const s = (await r.json()).items?.[0]?.statistics;
      if (s) return { ...old, handle: "@xylomining", followers: Number(s.subscriberCount), views: Number(s.viewCount), likes, videos: Number(s.videoCount) };
    } else console.warn("YouTube API", r.status);
  }
  if (!yt.length) return { ...old, likes };
  return { ...old, handle: "@xylomining", views: Math.max(yt.reduce((s, p) => s + (p.views ?? 0), 0), old.views ?? 0), likes, videos: Math.max(yt.length, old.videos ?? 0) };
}

function fromBuffer(name, handle) {
  const old = { ...empty(name, handle), ...(prevOf(name) ?? {}), handle };
  const mine = read(name === "Instagram" ? "postsig.json" : "poststt.json") ?? [];
  if (!mine.length) return null;
  const f = manual[name.toLowerCase()];
  return {
    platform: name, handle,
    followers: num(f) ?? old.followers ?? null,
    views: Math.max(mine.reduce((s, p) => s + (p.views ?? 0), 0), old.views ?? 0),
    likes: Math.max(mine.reduce((s, p) => s + (p.likes ?? 0), 0), old.likes ?? 0),
    videos: Math.max(mine.length, old.videos ?? 0),
  };
}

function tiktokFallback() {
  const m = read("data/tiktok_metrics.json");
  const tt = fromBuffer("TikTok", "@xylo_mining");
  if (tt) return tt;
  if (!m) return prevOf("TikTok") ?? null;
  const old = prevOf("TikTok") ?? empty("TikTok", "@xylo_mining");
  return { ...old, handle: "@xylo_mining", followers: num(manual.tiktok) ?? m.followers ?? old.followers, views: m.views ?? old.views, likes: m.likes ?? old.likes, videos: m.videos ?? old.videos };
}

// X and Reddit have no public stats API here: followers/posts (and Reddit karma)
// are manual counts in data/followers.json. Views/likes still come from the
// per-post files when they exist.
function social(name, handle, file) {
  const old = prevOf(name) ?? empty(name, handle);
  const mine = read(file) ?? [];
  const isX = name === "X";
  const followers = num(isX ? manual.x : manual.reddit) ?? old.followers ?? null;
  const posts = num(isX ? manual.xPosts : manual.redditPosts) ?? old.posts ?? (mine.length || null);
  if (!mine.length && followers == null && posts == null) return null;
  const row = {
    platform: name, handle, followers,
    views: mine.length ? Math.max(mine.reduce((s, p) => s + (p.views ?? 0), 0), old.views ?? 0) : old.views ?? null,
    likes: mine.length ? Math.max(mine.reduce((s, p) => s + (p.likes ?? 0), 0), old.likes ?? 0) : old.likes ?? null,
    videos: null, posts,
  };
  if (isX) row.following = num(manual.xFollowing) ?? old.following ?? null;
  else {
    row.karma = num(manual.redditKarma) ?? old.karma ?? null;
    row.postKarma = num(manual.redditPostKarma) ?? old.postKarma ?? null;
    row.commentKarma = num(manual.redditCommentKarma) ?? old.commentKarma ?? null;
    row.contributions = num(manual.redditContributions) ?? old.contributions ?? null;
  }
  return row;
}

const platforms = [
  await youtube(),
  fromBuffer("Instagram", "@xylo_mining"),
  tiktokFallback(),
  social("X", "@Xylo_Mining", "postsx.json"),
  social("Reddit", "u/xylo_mining", "postsrd.json"),
].filter(Boolean);

const sum = (k) => platforms.reduce((s, p) => s + (p[k] ?? 0), 0);
const out = {
  updatedAt: new Date().toISOString(),
  manualAsOf: manual.asOf ?? prev?.manualAsOf ?? null,
  totals: { views: sum("views"), likes: sum("likes"), followers: sum("followers"), videos: sum("videos") },
  platforms,
};
writeFileSync("stats.json", JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out, null, 2));
