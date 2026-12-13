const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const CACHE_FILE = path.join(DATA_DIR, 'ddragon-cache.json');

// Official Riot Stat Shards (not included in runesReforged.json)
const STAT_SHARDS = {
  5008: {
    id: 5008,
    name: 'Force adaptative',
    short: '+9 Force adapt.',
    icon: 'perk-images/StatMods/StatModsAdaptiveForceIcon.png'
  },
  5005: {
    id: 5005,
    name: "Vitesse d'attaque",
    short: '+10% AS',
    icon: 'perk-images/StatMods/StatModsAttackSpeedIcon.png'
  },
  5007: {
    id: 5007,
    name: 'Accélération de compétence',
    short: '+8 Haste',
    icon: 'perk-images/StatMods/StatModsCDRScalingIcon.png'
  },
  5010: {
    id: 5010,
    name: 'Vitesse de déplacement',
    short: '+2% MS',
    icon: 'perk-images/StatMods/StatModsMovementSpeedIcon.png'
  },
  5001: {
    id: 5001,
    name: 'PV par niveau',
    short: '+10-180 PV',
    icon: 'perk-images/StatMods/StatModsHealthScalingIcon.png'
  },
  5011: {
    id: 5011,
    name: 'PV bonus',
    short: '+65 PV',
    icon: 'perk-images/StatMods/StatModsHealthPlusIcon.png'
  },
  5013: {
    id: 5013,
    name: 'Ténacité et résistance aux ralentissements',
    short: '+10% Ténacité',
    icon: 'perk-images/StatMods/StatModsTenacityIcon.png'
  },
  5002: {
    id: 5002,
    name: 'Armure',
    short: '+6 Armure',
    icon: 'perk-images/StatMods/StatModsArmorIcon.png'
  },
  5003: {
    id: 5003,
    name: 'Résistance magique',
    short: '+8 RM',
    icon: 'perk-images/StatMods/StatModsMagicResIcon.png'
  }
};

let memoryCache = null;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function buildLookupTables(version, championJson, runesJson) {
  const championsById = {};
  const championsByKey = {};
  const championsList = [];

  for (const champ of Object.values(championJson.data || {})) {
    const entry = {
      id: champ.id,
      key: Number(champ.key),
      name: champ.name,
      title: champ.title,
      tags: champ.tags || [],
      iconUrl: `https://ddragon.leagueoflegends.com/cdn/${version}/img/champion/${champ.id}.png`,
      splashUrl: `https://ddragon.leagueoflegends.com/cdn/img/champion/splash/${champ.id}_0.jpg`,
      loadingUrl: `https://ddragon.leagueoflegends.com/cdn/img/champion/loading/${champ.id}_0.jpg`
    };
    championsById[entry.id] = entry;
    championsByKey[entry.key] = entry;
    championsList.push(entry);
  }

  championsList.sort((a, b) => a.name.localeCompare(b.name, 'fr'));

  const runeStylesById = {};
  const runesById = {};

  for (const tree of runesJson || []) {
    runeStylesById[tree.id] = {
      id: tree.id,
      key: tree.key,
      name: tree.name,
      iconUrl: `https://ddragon.leagueoflegends.com/cdn/img/${tree.icon}`
    };
    for (const slot of tree.slots || []) {
      for (const rune of slot.runes || []) {
        runesById[rune.id] = {
          id: rune.id,
          key: rune.key,
          name: rune.name,
          shortDesc: rune.shortDesc,
          treeId: tree.id,
          iconUrl: `https://ddragon.leagueoflegends.com/cdn/img/${rune.icon}`
        };
      }
    }
  }

  const shardsById = {};
  for (const [id, shard] of Object.entries(STAT_SHARDS)) {
    shardsById[Number(id)] = {
      ...shard,
      iconUrl: `https://ddragon.leagueoflegends.com/cdn/img/${shard.icon}`
    };
  }

  return {
    version,
    fetchedAt: Date.now(),
    championsById,
    championsByKey,
    championsList,
    runeStylesById,
    runesById,
    shardsById
  };
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} on ${url}`);
    return await res.json();
  } finally {
    clearTimeout(timeout);
  }
}

async function loadDDragon(forceRefresh = false) {
  ensureDataDir();

  if (memoryCache && !forceRefresh) {
    return memoryCache;
  }

  let diskCache = null;
  if (fs.existsSync(CACHE_FILE)) {
    try {
      diskCache = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
      const ageHours = (Date.now() - (diskCache.fetchedAt || 0)) / (1000 * 60 * 60);
      if (!forceRefresh && ageHours < 24 && diskCache.championsList && diskCache.championsList.length > 100) {
        memoryCache = diskCache;
        return memoryCache;
      }
    } catch {
      diskCache = null;
    }
  }

  try {
    const versions = await fetchJson('https://ddragon.leagueoflegends.com/api/versions.json');
    const latest = versions[0];
    const [championJson, runesJson] = await Promise.all([
      fetchJson(`https://ddragon.leagueoflegends.com/cdn/${latest}/data/fr_FR/champion.json`),
      fetchJson(`https://ddragon.leagueoflegends.com/cdn/${latest}/data/fr_FR/runesReforged.json`)
    ]);

    memoryCache = buildLookupTables(latest, championJson, runesJson);
    fs.writeFileSync(CACHE_FILE, JSON.stringify(memoryCache), 'utf8');
    return memoryCache;
  } catch (err) {
    if (diskCache) {
      memoryCache = diskCache;
      return memoryCache;
    }
    // Minimal emergency fallback if completely offline on very first run
    const fallbackChamps = [
      { id: 'MissFortune', key: 21, name: 'Miss Fortune', title: 'Chasseur de primes', tags: ['Marksman', 'Mage'] },
      { id: 'Ahri', key: 103, name: 'Ahri', title: 'Renard à neuf queues', tags: ['Mage', 'Assassin'] },
      { id: 'Darius', key: 122, name: 'Darius', title: 'Main de Noxus', tags: ['Fighter', 'Tank'] },
      { id: 'Lux', key: 99, name: 'Lux', title: 'Dame de lumière', tags: ['Mage', 'Support'] },
      { id: 'Jinx', key: 222, name: 'Jinx', title: 'Gâchette folle', tags: ['Marksman'] },
      { id: 'Yasuo', key: 157, name: 'Yasuo', title: 'Disgracié', tags: ['Fighter', 'Assassin'] }
    ];
    const fakeChampData = { data: {} };
    for (const c of fallbackChamps) fakeChampData.data[c.id] = c;
    memoryCache = buildLookupTables('15.1.1', fakeChampData, []);
    memoryCache.offlineFallback = true;
    memoryCache.error = err.message;
    return memoryCache;
  }
}

function getChampionByKey(ddragon, key) {
  return ddragon?.championsByKey?.[Number(key)] || null;
}

function getChampionById(ddragon, id) {
  if (!ddragon || !id) return null;
  if (ddragon.championsById[id]) return ddragon.championsById[id];
  const lower = String(id).toLowerCase().replace(/[^a-z0-9]/g, '');
  return (
    ddragon.championsList.find(
      (c) =>
        c.id.toLowerCase() === lower ||
        c.name.toLowerCase().replace(/[^a-z0-9]/g, '') === lower
    ) || null
  );
}

function formatRunes(ddragon, rawRunes) {
  if (!rawRunes) return null;
  const primaryStyleId = Number(rawRunes.primaryStyleId) || 0;
  const subStyleId = Number(rawRunes.subStyleId) || 0;
  const primaryPerkIds = (rawRunes.primaryPerkIds || []).map(Number).filter(Boolean);
  const subPerkIds = (rawRunes.subPerkIds || []).map(Number).filter(Boolean);
  const statPerkIds = (rawRunes.statPerkIds || []).map(Number).filter(Boolean);

  if (!primaryStyleId && primaryPerkIds.length === 0) return null;

  return {
    primaryStyleId,
    subStyleId,
    primaryStyle: ddragon?.runeStylesById?.[primaryStyleId] || { id: primaryStyleId, name: `Arbre #${primaryStyleId}`, iconUrl: '' },
    subStyle: ddragon?.runeStylesById?.[subStyleId] || { id: subStyleId, name: `Arbre #${subStyleId}`, iconUrl: '' },
    primaryPerks: primaryPerkIds.map((id) => ddragon?.runesById?.[id] || { id, name: `Rune #${id}`, iconUrl: '' }),
    subPerks: subPerkIds.map((id) => ddragon?.runesById?.[id] || { id, name: `Rune #${id}`, iconUrl: '' }),
    statPerks: statPerkIds.map((id) => ddragon?.shardsById?.[id] || { id, name: `Bonus #${id}`, short: `#${id}`, iconUrl: '' }),
    selectedPerkIds: [...primaryPerkIds, ...subPerkIds, ...statPerkIds]
  };
}

module.exports = {
  loadDDragon,
  getChampionByKey,
  getChampionById,
  formatRunes,
  STAT_SHARDS
};
