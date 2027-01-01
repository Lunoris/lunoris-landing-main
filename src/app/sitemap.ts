import type { MetadataRoute } from "next";
import { getAllNews } from "@/lib/newsStore";
import { siteUrl } from "@/lib/siteUrl";

export const revalidate = 300;

const PAGES = ["", "/news", "/team", "/dream-levels", "/retro-levels", "/nightmare"];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const articles = await getAllNews();
  return [
    ...PAGES.map((path) => ({ url: `${siteUrl}${path}` })),
    ...articles.map((article) => {
      const published = Date.parse(article.date);
      return {
        url: `${siteUrl}/news/${article.slug}`,
        ...(Number.isNaN(published) ? {} : { lastModified: new Date(published) }),
      };
    }),
  ];
}
