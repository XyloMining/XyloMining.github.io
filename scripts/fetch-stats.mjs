// Builds stats.json (views, likes, followers per platform) for the stats page.
// Schema: { updated, manualAsOf, totals, platforms } - the page validator reads `updated`.
// YouTube: Data API channel totals when YOUTUBE_API_KEY is set, otherwise the sum of views in postsyt.json (never below the last known total). Likes are the sum of per-video likes in postsyt.json (channel statistics has no like total; Studio shows 1 like in the last 28 days, 3 lifetime in postsyt), never below the last known total.
// Instagram and TikTok: postsig.json / poststt.json (per-post views, likes) from Buffer. Totals cover posts published through Buffer.
// X and Reddit: no public stats API here, so followers/posts (X also following; Reddit also karma post+comment and contributions) are manual counts in data/followers.json, merged here. Karma is not counted as likes. Views/likes come from postsx.json / postsrd.json when they report any.
// TikTok falls back to data/tiktok_metrics.json only if poststt.json is missing.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const read = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null);
const prev = read("stats.json");
const prevOf = (name) => prev?.platforms?.find((p) => p.platform === name);
const YT_CHANNEL = "UCXUPLb9x-nzQb-0H3A5WVow";
const empty = (platform, handle) => ({ platform, handle, followers: null, views: null, likes: null, videos: null });
const manual = read("data/followers.json") ?? {};
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const sumBy = (rows, k) => rows.reduce((s, p) => s + (p[k] ?? 0), 0);

async function youtube() {
  const old = prevOf("YouTube") ?? empty("YouTube", "@xylomining");
  const yt = read("postsyt.json") ?? [];
  const likes = yt.length ? Math.max(sumBy(yt, "likes"), old.likes ?? 0) : old.likes ?? null;
  const key = process.env.YOUTUBE_API_KEY;
  if (key) {
    const r = await fetch(`https://www.googleapis.com/youtube/v3/channels?part=statistics&id=${YT_CHANNEL}&key=${key}`);
    if (r.ok) {
      const s = (await r.json()).items?.[0]?.statistics;
      if (s) return { platform: "YouTube", handle: "@xylomining", followers: Number(s.subscriberCount), views: Number(s.viewCount), likes, videos: Number(s.videoCount) };
    } else console.warn("YouTube API", r.status);
  }
  if (!yt.length) return { ...old, likes };
  return { platform: "YouTube", handle: "@xylomining", followers: old.followers ?? null, views: Math.max(sumBy(yt, "views"), old.views ?? 0), likes, videos: Math.max(yt.length, old.videos ?? 0) };
}

function fromBuffer(name, handle) {
  const old = { ...empty(name, handle), ...(prevOf(name) ?? {}), handle };
  const mine = read(name === "Instagram" ? "postsig.json" : "poststt.json") ?? [];
  if (!mine.length) return null;
  return {
    platform: name, handle,
    followers: num(manual[name.toLowerCase()]) ?? old.followers ?? null,
    views: Math.max(sumBy(mine, "views"), old.views ?? 0),
    likes: Math.max(sumBy(mine, "likes"), old.likes ?? 0),
    videos: Math.max(mine.length, old.videos ?? 0),
  };
}

function tiktok() {
  const tt = fromBuffer("TikTok", "@xylo_mining");
  if (tt) return tt;
  const m = read("data/tiktok_metrics.json");
  if (!m) return prevOf("TikTok") ?? null;
  const old = prevOf("TikTok") ?? empty("TikTok", "@xylo_mining");
  return { ...old, handle: "@xylo_mining", followers: num(manual.tiktok) ?? m.followers ?? old.followers, views: m.views ?? old.views, likes: m.likes ?? old.likes, videos: m.videos ?? old.videos };
}

function social(name, handle, file) {
  const old = prevOf(name) ?? empty(name, handle);
  const mine = read(file) ?? [];
  const isX = name === "X";
  const followers = num(isX ? manual.x : manual.reddit) ?? old.followers ?? null;
  const posts = num(isX ? manual.xPosts : manual.redditPosts) ?? old.posts ?? (mine.length || null);
  if (!mine.length && followers == null && posts == null) return null;
  const views = sumBy(mine, "views");
  const likes = sumBy(mine, "likes");
  const row = {
    platform: name, handle, followers,
    views: views > 0 ? Math.max(views, old.views ?? 0) : old.views > 0 ? old.views : null,
    likes: likes > 0 ? Math.max(likes, old.likes ?? 0) : old.likes > 0 ? old.likes : null,
    videos: null, posts,
  };
  if (isX) { row.following = num(manual.xFollowing) ?? old.following ?? null; row.reposts = num(manual.xReposts) ?? old.reposts ?? null; }
  else {
    row.karma = num(manual.redditKarma) ?? old.karma ?? null;
    row.postKarma = num(manual.redditPostKarma) ?? old.postKarma ?? null;
    row.commentKarma = num(manual.redditCommentKarma) ?? old.commentKarma ?? null;
    row.contributions = num(manual.redditContributions) ?? old.contributions ?? null; row.comments = num(manual.redditComments) ?? old.comments ?? null; row.postScore = num(manual.redditPostScore) ?? old.postScore ?? null; row.commentsReceived = num(manual.redditCommentsReceived) ?? old.commentsReceived ?? null;
  }
  return row;
}

const platforms = [
  await youtube(),
  tiktok(),
  fromBuffer("Instagram", "@xylo_mining"),
  social("Reddit", "u/xylo_mining", "postsrd.json"),
  social("X", "@Xylo_Mining", "postsx.json"),
].filter(Boolean);

const total = (k) => platforms.reduce((s, p) => s + (p[k] ?? 0), 0);
const out = {
  updated: new Date().toISOString(),
  manualAsOf: manual.asOf ?? prev?.manualAsOf ?? null,
  totals: { views: total("views"), likes: total("likes"), followers: total("followers"), videos: total("videos") },
  platforms,
};
writeFileSync("stats.json", JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out, null, 2));
