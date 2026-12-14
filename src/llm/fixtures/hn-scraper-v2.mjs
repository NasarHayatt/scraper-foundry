const BASE = 'https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=50';

async function getPage(page) {
    for (let attempt = 1; attempt <= 2; attempt++) {
        const res = await fetch(`${BASE}&page=${page}`, { headers: { 'user-agent': 'scraper-foundry/0.1' } });
        if (res.ok) return res.json();
        if (attempt === 2) throw new Error(`HN API returned ${res.status} for page ${page}`);
    }
}

export default async function scrape({ maxItems = 100, log = () => {} } = {}) {
    const rows = [];
    const seen = new Set();
    for (let page = 0; page < 10 && rows.length < maxItems; page++) {
        const data = await getPage(page);
        log(`page ${page}: ${data.hits.length} hits`);
        if (!data.hits.length) break;
        for (const hit of data.hits) {
            if (seen.has(hit.objectID) || rows.length >= maxItems) continue;
            seen.add(hit.objectID);
            rows.push({
                id: hit.objectID,
                title: hit.title,
                url: hit.url || null,
                hnUrl: `https://news.ycombinator.com/item?id=${hit.objectID}`,
                points: Number(hit.points) || 0,
                author: hit.author,
                commentsCount: Number(hit.num_comments) || 0,
                createdAt: hit.created_at,
            });
        }
    }
    return rows;
}
