import fs from 'fs/promises';
import path from 'path';

const DATA_PATH = path.resolve('./data/characters.json');
const ANILIST_URL = ['https://', 'graphql.', 'anilist.co'].join('');

const QUERY = `
query ($search: String) {
  Character(search: $search) {
    name {
      full
    }
    image {
      large
    }
  }
}
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchPortrait(searchTerm) {
  const response = await fetch(ANILIST_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'User-Agent': 'VerseClash-DeckBuilder/1.0',
    },
    body: JSON.stringify({
      query: QUERY,
      variables: { search: searchTerm },
    }),
  });

  if (response.status === 429) {
    const retryAfter = Number(response.headers.get('retry-after')) || 60;
    console.log(`⏳ Rate limited! Waiting ${retryAfter} seconds before retrying...`);
    await sleep(retryAfter * 1000);
    return fetchPortrait(searchTerm);
  }

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} - ${text.slice(0, 80)}`);
  }

  const json = JSON.parse(text);
  return json?.data?.Character?.image?.large || '';
}

async function run() {
  const raw = await fs.readFile(DATA_PATH, 'utf-8');
  const characters = JSON.parse(raw);

  console.log(`Resuming portrait fetch for ${characters.length} characters...\n`);

  for (let i = 0; i < characters.length; i++) {
    const char = characters[i];

    if (char.image && char.image.startsWith('http')) {
      console.log(`[${i + 1}/${characters.length}] ⏭️  Skipped (already saved): ${char.name}`);
      continue;
    }

    try {
      const imageUrl = await fetchPortrait(char.anilistSearch || char.name);
      char.image = imageUrl;
      console.log(`[${i + 1}/${characters.length}] ✅ ${char.name} -> ${imageUrl ? 'Found' : 'Not Found'}`);

      // Save progress after every successful hit
      await fs.writeFile(DATA_PATH, JSON.stringify(characters, null, 2), 'utf-8');
    } catch (err) {
      console.error(`[${i + 1}/${characters.length}] ❌ Failed ${char.name}: ${err.message}`);
    }

    // 2.2s delay keeps us safely under AniList's 30 req/min limit
    await sleep(2200);
  }

  console.log('\n🎉 All done! data/characters.json is completely updated.');
}

run();

