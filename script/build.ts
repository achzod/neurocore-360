import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import { rm, readFile, readdir } from "fs/promises";
import {
  BLOG_CATEGORY_SLUGS,
  isCanonicalBlogArticleSlug,
  isIndexableBlogArticle,
} from "../client/src/data/blogSeo";

// server deps to bundle to reduce openat(2) syscalls
// which helps cold start times
const allowlist = [
  "@google/generative-ai",
  "axios",
  "connect-pg-simple",
  "cors",
  "date-fns",
  "drizzle-orm",
  "drizzle-zod",
  "express",
  "express-rate-limit",
  "express-session",
  "jsonwebtoken",
  "marked",
  "memorystore",
  "multer",
  "nanoid",
  "nodemailer",
  "openai",
  "passport",
  "passport-local",
  "pg",
  "p-limit",
  "stripe",
  "uuid",
  "ws",
  "xlsx",
  "zod",
  "zod-validation-error",
];

async function assertAcyclicStaticChunkGraph() {
  const assetsDir = "dist/public/assets";
  const files = (await readdir(assetsDir)).filter((file) => file.endsWith(".js"));
  const graph = new Map<string, string[]>();
  const staticImport = /(?:from\s*|import\s*)["']\.\/([^"']+\.js)["']/g;

  for (const file of files) {
    const source = await readFile(`${assetsDir}/${file}`, "utf8");
    graph.set(file, [...source.matchAll(staticImport)].map((match) => match[1]));
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (file: string, path: string[]) => {
    if (visiting.has(file)) {
      const cycleStart = path.indexOf(file);
      throw new Error(`Static chunk cycle: ${[...path.slice(cycleStart), file].join(" -> ")}`);
    }
    if (visited.has(file)) return;
    visiting.add(file);
    for (const dependency of graph.get(file) || []) visit(dependency, [...path, file]);
    visiting.delete(file);
    visited.add(file);
  };

  for (const file of files) visit(file, []);
  console.log(`client chunk graph: ${files.length} JS chunks, no static cycle`);
}

async function buildAll() {
  await rm("dist", { recursive: true, force: true });

  // Generate blog-articles.json before Vite build so it's included in public/
  console.log("generating blog-articles.json...");
  const { getAllArticles } = await import("../client/src/data/blogArticles");
  const { writeFile } = await import("fs/promises");
  const { resolve } = await import("path");
  const allArticles = getAllArticles();
  const articles = allArticles.filter((article) =>
    isCanonicalBlogArticleSlug(article.slug),
  );
  await writeFile(resolve("client", "public", "blog-articles.json"), JSON.stringify(articles));
  // Light index for listing pages + one body file per article (the full dump
  // above stays for the server and as a client fallback). See client/src/lib/blogData.ts.
  {
    const { mkdir } = await import("fs/promises");
    const index = articles.map(({ content: _content, ...meta }: any) => meta);
    await writeFile(resolve("client", "public", "blog-index.json"), JSON.stringify(index));
    const contentDir = resolve("client", "public", "blog-content");
    await rm(contentDir, { recursive: true, force: true });
    await mkdir(contentDir, { recursive: true });
    await Promise.all(
      articles.map((article: any) =>
        writeFile(
          resolve(contentDir, `${article.slug}.json`),
          JSON.stringify({ slug: article.slug, content: article.content }),
        ),
      ),
    );
    console.log(`blog-index.json + blog-content/: ${articles.length} articles split`);
  }
  console.log(
    `blog-articles.json: ${articles.length} canonical articles (${allArticles.length - articles.length} redirected aliases excluded)`,
  );

  // Generate sitemap.xml with all blog articles
  console.log("generating sitemap.xml...");
  const BASE = "https://apexlabs.achzodcoaching.com";
  const sitemapLoc = (pathname: string) =>
    `${BASE}${pathname
      .split("/")
      .map((segment, index) => (index === 0 ? "" : encodeURIComponent(segment)))
      .join("/")}`;
  const staticPages = [
    "/",
    "/offers/discovery-scan",
    "/offers/anabolic-bioscan",
    "/offers/ultimate-scan",
    "/offers/blood-analysis",
    "/offers/formcheck",
    "/offers/peptides-engine",
    "/offers/guide-peptides",
    "/offers/anabolic-code",
    "/blog",
    "/faq",
    "/press",
    "/deduction-coaching",
  ];
  const pillarPages = [
    "/blog/pilier/perte-de-gras",
    "/blog/pilier/testosterone-hormones",
    "/blog/pilier/bilan-sanguin",
    "/blog/pilier/peptides-peds",
  ];
  // No trustworthy modification timestamps are stored for these pages.
  // Omit lastmod instead of claiming each build or publication date was an edit.
  const sitemapEntries = [...staticPages, ...pillarPages].map(
    (pathname) => `  <url><loc>${sitemapLoc(pathname)}</loc></url>`
  );
  const indexableArticles = articles.filter((article: any) => isIndexableBlogArticle(article));
  for (const article of indexableArticles) {
    sitemapEntries.push(
      `  <url><loc>${sitemapLoc(`/blog/${article.slug}`)}</loc></url>`
    );
  }

  // Category pillar pages — one URL per non-empty canonical category.
  for (const slug of BLOG_CATEGORY_SLUGS) {
    // SARMs/PED content stays online pending legal/business review, but is
    // intentionally noindex and therefore must not be advertised in sitemap.
    if (slug === "sarms") continue;
    const count = articles.filter((a: any) => a.category === slug).length;
    if (count === 0) continue;
    sitemapEntries.push(
      `  <url><loc>${sitemapLoc(`/blog/categorie/${slug}`)}</loc></url>`
    );
  }
  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapEntries.join("\n")}\n</urlset>\n`;
  await writeFile(resolve("client", "public", "sitemap.xml"), sitemapXml);
  console.log(`sitemap.xml: ${sitemapEntries.length} URLs`);

  console.log("building client...");
  await viteBuild();
  await assertAcyclicStaticChunkGraph();

  console.log("building server...");
  const pkg = JSON.parse(await readFile("package.json", "utf-8"));
  const allDeps = [
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ];
  const externals = allDeps.filter((dep) => !allowlist.includes(dep));

  await esbuild({
    entryPoints: ["server/index.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/index.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: true,
    sourcemap: true,
    external: externals,
    logLevel: "info",
  });
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
