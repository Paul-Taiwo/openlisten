import { rawMentionSchema } from '@openlisten/core';
import { DomUtils, parseDocument } from 'htmlparser2';

import { plainText } from './text.ts';

export interface FeedItem {
  link: string | null;
  title: string;
  body: string;
  author: string | null;
  date: Date | null;
}

type Element = ReturnType<typeof DomUtils.getElementsByTagName>[number];

const feedRoots = new Set(['rss', 'feed', 'rdf:RDF']);
const itemTags = new Set(['item', 'entry']);

function child(item: Element, names: string[]): Element | null {
  return DomUtils.findOne(
    (node) => names.includes(node.name),
    item.children,
    false,
  );
}

function childText(item: Element, names: string[]): string | null {
  const node = child(item, names);
  const text = node === null ? '' : DomUtils.textContent(node).trim();
  return text === '' ? null : text;
}

function itemLink(item: Element): string | null {
  const atomLink = DomUtils.findOne(
    (node) =>
      node.name === 'link' &&
      node.attribs.href !== undefined &&
      (node.attribs.rel ?? 'alternate') === 'alternate',
    item.children,
    false,
  );
  return (
    [
      atomLink?.attribs.href ?? '',
      childText(item, ['link']) ?? '',
      childText(item, ['guid']) ?? '',
    ].find(
      (candidate) => rawMentionSchema.shape.url.safeParse(candidate).success,
    ) ?? null
  );
}

function itemAuthor(item: Element): string | null {
  const author = child(item, ['author']);
  const atomName = author === null ? null : childText(author, ['name']);
  return atomName ?? childText(item, ['dc:creator', 'author']);
}

function itemDate(item: Element): Date | null {
  const text = childText(item, ['pubDate', 'published', 'updated', 'dc:date']);
  const date = text === null ? null : new Date(text);
  return date === null || Number.isNaN(date.getTime()) ? null : date;
}

export function readFeedItems(xml: string): FeedItem[] {
  const document = parseDocument(xml, { xmlMode: true });
  const isFeed =
    DomUtils.findOne(
      (node) => feedRoots.has(node.name),
      document.children,
      false,
    ) !== null;
  if (!isFeed) throw new Error('Response is not an RSS or Atom feed');
  return DomUtils.getElementsByTagName(
    (name) => itemTags.has(name),
    document.children,
  ).map((item) => ({
    link: itemLink(item),
    title: childText(item, ['title']) ?? '',
    body: plainText(
      childText(item, [
        'content:encoded',
        'content',
        'description',
        'summary',
      ]) ?? '',
    ),
    author: itemAuthor(item),
    date: itemDate(item),
  }));
}
