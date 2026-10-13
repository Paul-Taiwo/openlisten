import { rawMentionSchema } from '@openlisten/core';
import { DomUtils, parseDocument } from 'htmlparser2';

import { FEED_ITEM_TAGS, FEED_ROOTS } from '../constants.ts';
import { plainText } from './plainText.ts';
import type { FeedElement, FeedItem } from '../types.ts';

function child(item: FeedElement, names: string[]): FeedElement | null {
  return DomUtils.findOne(
    (node) => names.includes(node.name),
    item.children,
    false,
  );
}

function childText(item: FeedElement, names: string[]): string | null {
  const node = child(item, names);
  const text = node === null ? '' : DomUtils.textContent(node).trim();
  return text === '' ? null : text;
}

function itemLink(item: FeedElement): string | null {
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

function itemAuthor(item: FeedElement): string | null {
  const author = child(item, ['author']);
  const atomName = author === null ? null : childText(author, ['name']);
  return atomName ?? childText(item, ['dc:creator', 'author']);
}

function itemDate(item: FeedElement): Date | null {
  const text = childText(item, ['pubDate', 'published', 'updated', 'dc:date']);
  const date = text === null ? null : new Date(text);
  return date === null || Number.isNaN(date.getTime()) ? null : date;
}

export function readFeedItems(xml: string): FeedItem[] {
  const document = parseDocument(xml, { xmlMode: true });
  const isFeed =
    DomUtils.findOne(
      (node) => FEED_ROOTS.has(node.name),
      document.children,
      false,
    ) !== null;
  if (!isFeed) throw new Error('Response is not an RSS or Atom feed');
  return DomUtils.getElementsByTagName(
    (name) => FEED_ITEM_TAGS.has(name),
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
