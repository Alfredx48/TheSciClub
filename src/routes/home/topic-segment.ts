import type { FeedItem, HomeSegment, HomeTopic } from '@/lib/home/types';

/** How many a single-kind pill lists (matches SEGMENT_TOPICS in feed.ts). */
const SEGMENT_TOPICS = 40;

function topicItem(topic: HomeTopic): FeedItem {
  return topic.photo
    ? { kind: 'photo', key: `topic:${topic.id}`, topic }
    : { kind: 'topic', key: `topic:${topic.id}`, topic };
}

/**
 * Topic-only feed builder for Home, avoiding static imports of Events and Peers
 * ranking modules while Home displays posts alone.
 */
export function topicsInSegment(segment: HomeSegment, topics: readonly HomeTopic[]): FeedItem[] {
  let items: FeedItem[];
  switch (segment) {
    case 'everything':
      items = topics.map(topicItem);
      break;
    case 'questions':
      items = topics
        .filter((topic) => topic.isQuestion)
        .slice(0, SEGMENT_TOPICS)
        .map(topicItem);
      break;
    case 'topics':
      items = topics
        .filter((topic) => !topic.photo)
        .slice(0, SEGMENT_TOPICS)
        .map(topicItem);
      break;
    case 'photos':
      items = topics.filter((topic) => topic.photo).map(topicItem);
      break;
    case 'events':
    case 'people':
      return [];
  }
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.key)) return false;
    seen.add(item.key);
    return true;
  });
}
