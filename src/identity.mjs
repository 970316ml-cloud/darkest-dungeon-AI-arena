// battle.seed is the mutable RNG state, not an encounter identifier.
export function battleIdentity(s){
  if(s.battle_id)return s.battle_id;
  const raid=s.raw?.['persist.raid.json'];
  return JSON.stringify([raid?.raid_instance?.id??null,raid?.start_elapsed_time??null,raid?.in_area??null,raid?.areatile??null,raid?.stat_database?.BATTLE_COMPLETED?.count??0]);
}
