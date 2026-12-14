const BASE = 'https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=50';

export default async function scrape({ maxItems = 100, log = () => {} } = {}) {
    const res = await fetch(BASE, { headers: { 'user-agent': 'scraper-foundry/0.1' } });
    if (!res.ok) throw new Error(`HN API returned ${res.status}`);
    const data = await res.json();
    log(`page 0: ${data.hits.length} hits`);
    return data.hits.slice(0, maxItems).map((hit) => ({
        id: hit.objectID,
        title: hit.title,
        url: hit.url || null,
        hnUrl: `https://news.ycombinator.com/item?id=${hit.objectID}`,
        points: String(hit.points),
        author: hit.author,
        commentsCount: hit.num_comments || 0,
        createdAt: hit.created_at,
    }));
}
