import * as cheerio from 'cheerio';

export function extractMetadata(html) {
  const $ = cheerio.load(html);
  const clean = (value) => value?.trim() || null;
  return {
    pageTitle: clean($('head title').first().text()),
    metaDescription: clean($('meta[name="description" i]').attr('content')),
    canonicalUrl: clean($('link[rel="canonical" i]').attr('href')),
    firstH1: clean($('h1').first().text()),
    ogTitle: clean($('meta[property="og:title"]').attr('content')),
    ogDescription: clean($('meta[property="og:description"]').attr('content')),
  };
}
