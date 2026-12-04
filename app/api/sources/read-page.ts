import { cleanText, decodeEntities, type Page } from '@/lib/sources';

const SKIP =
  'script, style, noscript, template, svg, iframe, head, title, nav, footer, aside, form, button, select';
const BLOCK =
  'p, div, br, li, h1, h2, h3, h4, h5, h6, tr, section, article, blockquote, pre, dt, dd';

// Readable title and text of a fetched page, using Workers' HTMLRewriter.
export async function readPage(
  page: Page,
): Promise<{ title: string; text: string }> {
  if (page.type === 'text/plain')
    return { title: '', text: cleanText(page.body) };
  const depth = { skip: 0, main: 0 };
  // Counts open elements of one kind, so text knows whether it is inside.
  const track = (key: keyof typeof depth) => ({
    element(el: Element) {
      depth[key]++;
      try {
        el.onEndTag(() => {
          depth[key]--;
        });
      } catch {
        // Void or self-closing: nothing inside.
        depth[key]--;
      }
    },
  });
  let title = '';
  let ogTitle = '';
  const parts: string[] = [];
  const mainParts: string[] = [];
  const push = (text: string) => {
    if (depth.skip > 0) return;
    parts.push(text);
    if (depth.main > 0) mainParts.push(text);
  };
  const rewriter = new HTMLRewriter()
    .on(SKIP, track('skip'))
    .on('main, article, [role="main"]', track('main'))
    .on('title', {
      text(t) {
        title += t.text;
      },
    })
    .on('meta[property="og:title"]', {
      element(el) {
        ogTitle = el.getAttribute('content') ?? '';
      },
    })
    .on(BLOCK, {
      element() {
        push('\n');
      },
    })
    .onDocument({
      text(t) {
        push(t.text);
      },
    });
  await rewriter.transform(new Response(page.body)).text();
  const main = cleanText(mainParts.join(''));
  return {
    title: cleanText(decodeEntities(title || ogTitle))
      .replace(/\n/g, ' ')
      .slice(0, 200),
    // The page's main content when it marks one, else everything readable.
    text: cleanText(
      decodeEntities((main.length >= 200 ? mainParts : parts).join('')),
    ),
  };
}
