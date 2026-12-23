import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { asDownload, contentDisposition, documentFileName } from '@/modules/platform/files/disposition';

/**
 * A file pressed in the app is DOWNLOADED and opens no window of its own (the
 * owner, 2026-12-22: «filelarni alohida oynada ochadgan qilma togridan togri
 * skachat qilib olinsa ham boladi»). The press itself is proven in a browser
 * (`m9zzzm-fayl-yuklash.desktop`); this is the rule for the next link somebody
 * writes: an anchor to one of our file routes never asks for a new tab.
 */
function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return tsxFiles(path);
    return entry.name.endsWith('.tsx') ? [path] : [];
  });
}

function fileAnchors(file: string, source: string) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: { where: string; newTab: boolean }[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText() === 'a') {
      const attrs = node.attributes.properties.filter(ts.isJsxAttribute);
      const href = attrs.find((a) => a.name.getText() === 'href')?.initializer?.getText() ?? '';
      if (/^\{?["'`]\/api\//.test(href)) {
        found.push({
          where: `${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1}`,
          newTab: attrs.some((a) => a.name.getText() === 'target'),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

describe('file links', () => {
  it('no link to a file route opens a new tab', () => {
    const anchors = tsxFiles('src').flatMap((file) => fileAnchors(file, readFileSync(file, 'utf8')));
    // The walk has to have found the links, or an empty list passes for a clean one.
    expect(anchors.length).toBeGreaterThan(20);
    expect(anchors.filter((a) => a.newTab).map((a) => a.where)).toEqual([]);
  });

  it('the walk sees a new-tab link when there is one', () => {
    const found = fileAnchors('x.tsx', 'const x = <a href={`/api/attachments/${id}`} target="_blank">f</a>;');
    expect(found).toEqual([{ where: 'x.tsx:1', newTab: true }]);
  });
});

describe('a download link’s disposition', () => {
  it('turns «inline» into a download and keeps both spellings of the name', () => {
    expect(asDownload(`inline; filename="____.pdf"; filename*=UTF-8''%D0%B0%D0%BA%D1%82.pdf`)).toBe(
      `attachment; filename="____.pdf"; filename*=UTF-8''%D0%B0%D0%BA%D1%82.pdf`,
    );
  });

  it('leaves a download a download, and gives one to a route that said nothing', () => {
    expect(asDownload('attachment; filename="plan-v1.xlsx"')).toBe('attachment; filename="plan-v1.xlsx"');
    expect(asDownload('inline')).toBe('attachment');
    expect(asDownload(null)).toBe('attachment');
  });
});

describe('a document’s file name', () => {
  it('is what the paper is about, blank parts left out', () => {
    expect(documentFileName(['TAS-012', '01A123BC', 'invoys'], 'xlsx')).toBe('TAS-012 01A123BC invoys.xlsx');
    expect(documentFileName(['TAS-012', null, ' ', 'invoys'], 'xlsx')).toBe('TAS-012 invoys.xlsx');
    expect(documentFileName([null], 'pdf')).toBe('file.pdf');
  });

  it('carries nothing a disk or a header refuses', () => {
    expect(documentFileName(['A/B\\C:"d"\r\n*', 'akt'], 'pdf')).toBe('A B C d akt.pdf');
  });

  it('survives the header in Cyrillic and Chinese', () => {
    expect(contentDisposition('唛头 акт.pdf', true)).toBe(
      `inline; filename="__ ___.pdf"; filename*=UTF-8''${encodeURIComponent('唛头 акт.pdf')}`,
    );
  });

  it('no truck, plan or handover route names every file alike', () => {
    const routes = ['batches', 'plans', 'handovers'].flatMap((dir) =>
      (readdirSync(join('src/app/api', dir), { recursive: true }) as string[])
        .filter((path) => path.endsWith('route.ts'))
        .map((path) => join('src/app/api', dir, path)),
    );
    const naming = routes.filter((file) => /content-disposition/i.test(readFileSync(file, 'utf8')));
    expect(naming.length).toBeGreaterThanOrEqual(6);
    expect(naming.filter((file) => /filename=/.test(readFileSync(file, 'utf8')))).toEqual([]);
  });
});
