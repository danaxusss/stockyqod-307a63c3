// Web image search (Serper or Brave, whichever secret is set), shared by
// product-image-search (people searching from the app) and image-automation
// (the n8n server). Provider selection lives in webSearch.ts.

import { braveRequest, hostOf, positive, serperRequest, text } from "./webSearch.ts";

export type ImageResult = {
  url: string;
  thumbnail: string;
  width: number | null;
  height: number | null;
  title: string;
  source: string;
  page: string | null;
};

export async function searchSerper(query: string): Promise<ImageResult[]> {
  const data = await serperRequest("images", { q: query, num: 30, gl: "ma", hl: "fr" });
  return (Array.isArray(data?.images) ? data.images : []).map((item: Record<string, unknown>) => ({
    url: text(item.imageUrl, 2000),
    thumbnail: text(item.thumbnailUrl, 2000) || text(item.imageUrl, 2000),
    width: positive(item.imageWidth),
    height: positive(item.imageHeight),
    title: text(item.title, 300),
    source: text(item.domain, 200) || hostOf(text(item.link, 2000)),
    page: text(item.link, 2000) || null,
  }));
}

export async function searchBrave(query: string): Promise<ImageResult[]> {
  const data = await braveRequest("images/search", { q: query, count: "30", safesearch: "strict" });
  // deno-lint-ignore no-explicit-any
  return (Array.isArray(data?.results) ? data.results : []).map((item: Record<string, any>) => ({
    url: text(item.properties?.url, 2000),
    thumbnail: text(item.thumbnail?.src, 2000) || text(item.properties?.url, 2000),
    width: positive(item.properties?.width),
    height: positive(item.properties?.height),
    title: text(item.title, 300),
    source: text(item.source, 200) || hostOf(text(item.url, 2000)),
    page: text(item.url, 2000) || null,
  }));
}
