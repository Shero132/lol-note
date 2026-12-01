// Riot API から届いた「試合結果」と「タイムライン」から、分析に必要な数字だけを抜き出す。
// タイムラインは1試合で数百KBと大きいので、そのまま保存せず、小さくまとめてから保存する。

// 抜き出し方を変えたら数字を上げる（古い形で保存された試合を見分けるため）
export const EXTRACT_VERSION = 1;

// これより短い試合は「リメイク（試合不成立）」として分析から外す
const REMAKE_SECONDS = 300;

export function extractMatch(match, timeline, myPuuid) {
  const info = match.info;
  const parts = info.participants;
  const me = parts.find((p) => p.puuid === myPuuid);
  if (!me) throw new Error(`試合 ${match.metadata.matchId} に自分が見つかりません`);

  const position = me.teamPosition || me.individualPosition || '';
  const opp =
    parts.find((p) => p.teamId !== me.teamId && (p.teamPosition || p.individualPosition) === position && position) ||
    null;

  // 試合の長さ（秒）。古い試合ではミリ秒で入っていることがあるので直す
  let duration = info.gameDuration;
  if (!info.gameEndTimestamp && duration > 100000) duration = Math.round(duration / 1000);

  const record = {
    id: match.metadata.matchId,
    v: EXTRACT_VERSION,
    start: info.gameStartTimestamp || info.gameCreation,
    duration,
    queue: info.queueId,
    patch: (info.gameVersion || '').split('.').slice(0, 2).join('.'),
    remake: duration < REMAKE_SECONDS || parts.some((p) => p.gameEndedInEarlySurrender),
    me: me.participantId,
    opp: opp ? opp.participantId : null,
    position,
    win: !!me.win,
    players: parts.map(playerSummary),
    teams: Object.fromEntries((info.teams || []).map((t) => [t.teamId, teamSummary(t)])),
    frames: null,
    kills: [],
    objectives: [],
    buildings: [],
    myItems: [],
    mySkills: [],
  };

  if (timeline) addTimeline(record, timeline);
  return record;
}

function playerSummary(p) {
  const c = p.challenges || {};
  return {
    pid: p.participantId,
    team: p.teamId,
    champ: p.championName,
    pos: p.teamPosition || p.individualPosition || '',
    win: !!p.win,
    k: p.kills,
    d: p.deaths,
    a: p.assists,
    cs: (p.totalMinionsKilled || 0) + (p.neutralMinionsKilled || 0),
    gold: p.goldEarned,
    dmg: p.totalDamageDealtToChampions,
    taken: p.totalDamageTaken,
    vision: p.visionScore,
    wards: p.wardsPlaced,
    lvl: p.champLevel,
    items: [p.item0, p.item1, p.item2, p.item3, p.item4, p.item5, p.item6],
    spells: [p.summoner1Id, p.summoner2Id],
    keystone: p.perks?.styles?.[0]?.selections?.[0]?.perk ?? null,
    subStyle: p.perks?.styles?.[1]?.style ?? null,
    soloKills: c.soloKills ?? null,
    plates: c.turretPlatesTaken ?? null,
    kp: c.killParticipation ?? null,
    firstBlood: !!(p.firstBloodKill || p.firstBloodAssist),
  };
}

function teamSummary(t) {
  const o = t.objectives || {};
  return {
    win: !!t.win,
    dragons: o.dragon?.kills ?? 0,
    barons: o.baron?.kills ?? 0,
    heralds: o.riftHerald?.kills ?? 0,
    grubs: o.horde?.kills ?? 0,
    towers: o.tower?.kills ?? 0,
    firstTower: !!o.tower?.first,
    firstDragon: !!o.dragon?.first,
  };
}

function addTimeline(record, timeline) {
  const frames = timeline.info?.frames || [];
  const ids = record.players.map((p) => p.pid);

  // 1分ごとの記録：選手ごとに [0分, 1分, 2分, ...] の並びにする
  const gold = {};
  const cs = {};
  const xp = {};
  const lvl = {};
  for (const pid of ids) {
    gold[pid] = [];
    cs[pid] = [];
    xp[pid] = [];
    lvl[pid] = [];
  }
  for (const f of frames) {
    for (const pid of ids) {
      const pf = f.participantFrames?.[pid];
      if (!pf) continue;
      gold[pid].push(pf.totalGold ?? 0);
      cs[pid].push((pf.minionsKilled ?? 0) + (pf.jungleMinionsKilled ?? 0));
      xp[pid].push(pf.xp ?? 0);
      lvl[pid].push(pf.level ?? 0);
    }
  }
  record.frames = { gold, cs, xp, lvl };

  // 出来事：キル・オブジェクト・建物・自分の買い物とスキル上げ
  for (const f of frames) {
    for (const e of f.events || []) {
      switch (e.type) {
        case 'CHAMPION_KILL':
          record.kills.push({
            t: e.timestamp,
            killer: e.killerId || 0, // 0 はタワーやミニオンなどに倒された
            victim: e.victimId,
            assists: e.assistingParticipantIds || [],
            x: e.position?.x ?? null,
            y: e.position?.y ?? null,
          });
          break;
        case 'ELITE_MONSTER_KILL':
          record.objectives.push({
            t: e.timestamp,
            type: e.monsterType,
            sub: e.monsterSubType || null,
            team: e.killerTeamId,
            killer: e.killerId || 0,
          });
          break;
        case 'BUILDING_KILL':
          // teamId は「壊された側」のチーム
          record.buildings.push({
            t: e.timestamp,
            lostBy: e.teamId,
            type: e.buildingType,
            tower: e.towerType || null,
            lane: e.laneType || null,
          });
          break;
        case 'TURRET_PLATE_DESTROYED':
          record.buildings.push({ t: e.timestamp, lostBy: e.teamId, type: 'PLATE', tower: null, lane: e.laneType || null });
          break;
        case 'ITEM_PURCHASED':
          if (e.participantId === record.me) record.myItems.push({ t: e.timestamp, item: e.itemId });
          break;
        case 'SKILL_LEVEL_UP':
          if (e.participantId === record.me && e.levelUpType === 'NORMAL') record.mySkills.push(e.skillSlot);
          break;
      }
    }
  }
}
